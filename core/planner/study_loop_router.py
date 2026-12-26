"""Study Loop v1 API: setup -> study -> measure -> score -> rebuild routine.

State lives in the existing StudentStudySettings.ai_adjustments JSONB under
"study_loop_v1" (no migration, minimal integration). Scoring/routine are the
fixed formulas in core.planner.study_loop; AI is never used here.
Signals v1: quiz results, answer time, revision dates/results only.
"""

from __future__ import annotations

import logging
import uuid
from datetime import date, datetime, timedelta
from typing import Annotated, Any, Literal, TypeGuard
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import AliasChoices, BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth.dependencies import get_current_user
from core.auth.models import User
from core.common.database import get_db_session
from core.common.policy import can_access_student
from core.planner import study_loop as loop
from core.planner.models import StudentStudySettings

router = APIRouter(prefix="", tags=["Study Loop"])
STATE_KEY = "study_loop_v1"
MISTAKES_KEY = "quiz_mistakes_v1"
MAX_MISTAKES = 50


class TopicIn(BaseModel):
    id: str = Field(min_length=1, max_length=120)
    subject: str = Field(min_length=1, max_length=100)
    subject_slug: str | None = Field(default=None, max_length=100)
    subject_name_bn: str | None = Field(default=None, max_length=100)
    subject_name_en: str | None = Field(default=None, max_length=100)
    title: str = Field(min_length=1, max_length=200)
    title_bn: str | None = Field(default=None, max_length=200)
    title_en: str | None = Field(default=None, max_length=200)
    mark: Literal["not_started", "done", "shaky"] = "not_started"
    exam_importance: float = Field(default=1.0, ge=0.1, le=3.0)
    chapter_id: str | None = None
    concept_id: str | None = None


class SetupIn(BaseModel):
    class_level: int = Field(ge=1, le=13)
    exam_date: date
    daily_hours: float = Field(ge=0.5, le=12)
    focus_subjects: list[str] = Field(default_factory=list, max_length=2)
    group: Literal["science", "commerce", "arts", "not_applicable"] | None = None
    admission_candidate: bool = False
    target_track: str | None = Field(default=None, max_length=60)
    target_university: str | None = Field(default=None, max_length=120)
    topics: list[TopicIn] = Field(min_length=1, max_length=300)


class QuestionIn(BaseModel):
    correct: bool
    # Optional question identity for the daily-note mistakes list;
    # older clients that send only {correct} keep working.
    question_id: str | None = Field(default=None, max_length=120)
    subject: str | None = Field(default=None, max_length=100)
    chapter: str | None = Field(default=None, max_length=200)
    stem: str | None = Field(default=None, max_length=500)
    difficulty: Literal["easy", "medium", "hard"] = "medium"
    seconds: float | None = Field(default=None, ge=0, le=3600)
    expected_seconds: float | None = Field(default=None, gt=0, le=3600)
    hint_used: bool = False
    retries: int = Field(default=0, ge=0, le=10)


class AttemptIn(BaseModel):
    topic_id: str
    attempt_id: str | None = None  # idempotency: same quiz never counts twice
    kind: Literal["quiz", "check", "revision"] = "quiz"
    minutes: int | None = Field(default=None, ge=0, le=600)
    questions: list[QuestionIn] = Field(min_length=1, max_length=50)


class StudiedIn(BaseModel):
    topic_id: str
    # Syllabus Status toggle: set mark directly (allow downgrade).
    mark: Literal["not_started", "done", "shaky"] | None = None
    kind: str = "study"
    minutes: int | None = Field(default=None, ge=0, le=600)


async def _guard(user: User, student_id: uuid.UUID, db: AsyncSession) -> None:
    if not await can_access_student(user, student_id, db):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "FORBIDDEN_STUDENT_ACCESS",
                "message": "You cannot access this student's study loop.",
            },
        )


async def _settings(
    db: AsyncSession, student_id: uuid.UUID, create: bool = False
) -> StudentStudySettings | None:
    row = (
        await db.execute(
            select(StudentStudySettings).where(StudentStudySettings.student_id == student_id)
        )
    ).scalar_one_or_none()
    if row is None and create:
        row = StudentStudySettings(student_id=student_id)
        db.add(row)
        await db.flush()
    return row


def _state(row: StudentStudySettings | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return (row.ai_adjustments or {}).get(STATE_KEY)


def _is_setup(state: dict[str, Any] | None) -> TypeGuard[dict[str, Any]]:
    """A profile edit saved before setup (group/hours only) is not a
    setup: treating any truthy state as setup faked a routine with no
    topics/class/exam and hid the first-login wizard."""
    return bool(
        state and state.get("topics") and state.get("class_level") and state.get("exam_date")
    )


async def _save(
    db: AsyncSession,
    row: StudentStudySettings,
    state: dict[str, Any],
    mistakes: list[dict[str, Any]] | None = None,
) -> None:
    # Save selection + hard/easy mixture with every state save, so
    # class/routine/revision/practice all read one persisted selection.
    try:
        from core.planner.routine_mixtures import refresh_saved_mixture

        state = refresh_saved_mixture(state, datetime.now(ZoneInfo("Asia/Dhaka")).date())
    except Exception as _exc:
        logging.getLogger(__name__).debug("mixture refresh skipped: %s", _exc)
    adjustments = dict(row.ai_adjustments or {})
    adjustments[STATE_KEY] = state
    if mistakes is not None:
        adjustments[MISTAKES_KEY] = mistakes[-MAX_MISTAKES:]
    row.ai_adjustments = adjustments  # reassign so JSONB change is tracked
    await db.commit()


def collect_mistakes(
    existing: list[dict[str, Any]] | None, payload: AttemptIn, topic: dict[str, Any], today: date
) -> list[dict[str, Any]]:
    """Wrong answers from one attempt, capped, deduped by attempt+question.

    Stored in ai_adjustments["quiz_mistakes_v1"] so the daily note can
    list recent mistakes with a linked study-note excerpt. Questions
    without metadata still record subject/chapter from the topic.
    """
    mistakes = [m for m in (existing or []) if isinstance(m, dict)]
    seen = {(m.get("attempt_id"), m.get("question_id") or m.get("stem") or "") for m in mistakes}
    for q in payload.questions:
        if q.correct:
            continue
        key = (payload.attempt_id, q.question_id or q.stem or "")
        if payload.attempt_id and key in seen:
            continue
        seen.add(key)
        mistakes.append(
            {
                "question_id": q.question_id,
                "subject": q.subject or topic.get("subject_slug") or topic.get("subject"),
                "chapter": q.chapter or topic.get("title"),
                "stem": (q.stem or "")[:500],
                "topic_id": payload.topic_id,
                "attempt_id": payload.attempt_id,
                "date": today.isoformat(),
            }
        )
    return mistakes[-MAX_MISTAKES:]


def _part_progress(row: Any) -> dict[str, Any]:
    try:
        from core.revision.topper_parts import part_progress

        return part_progress(row)
    except Exception:
        return {}


def _record_completion(
    state: dict[str, Any], topic: dict[str, Any], kind: str, minutes: int | None, today: date
) -> dict[str, Any]:
    """Server completion ledger: parent/today/progress read this, not
    browser localStorage. Idempotent per date+kind+topic."""
    entries = list(state.get("completed_tasks") or [])
    key = (today.isoformat(), kind, str(topic.get("id")))
    entries = [
        e
        for e in entries
        if (str(e.get("date")), str(e.get("kind")), str(e.get("topic_id"))) != key
    ]
    entries.append(
        {
            "date": today.isoformat(),
            "kind": kind,
            "topic_id": str(topic.get("id")),
            "subject": topic.get("subject"),
            "subject_slug": topic.get("subject_slug"),
            "title": topic.get("title"),
            "minutes": int(minutes or 0),
        }
    )
    return {**state, "completed_tasks": entries[-200:]}


def _today_completion(
    state: dict[str, Any], routine: list[dict[str, Any]], today: date
) -> dict[str, Any]:
    entries = [
        e for e in state.get("completed_tasks") or [] if str(e.get("date")) == today.isoformat()
    ]
    # Streak: consecutive Dhaka days with any completion, ending today/yesterday.
    days = {str(e.get("date")) for e in state.get("completed_tasks") or []}
    streak, cursor = 0, today
    if cursor.isoformat() not in days:
        cursor -= timedelta(days=1)
    while cursor.isoformat() in days:
        streak += 1
        cursor -= timedelta(days=1)
    total = len(routine[0].get("tasks") or []) if routine else 0
    return {
        "date": today.isoformat(),
        "minutes": sum(int(e.get("minutes") or 0) for e in entries),
        "sessions_done": len(entries),
        "sessions_total": max(total, len(entries)),
        "streak_days": streak,
        "completed": entries,
    }


def _routine_with_completion(state: dict[str, Any], today: date) -> list[dict[str, Any]]:
    routine = loop.build_routine(state, today, days=7)
    entries = [
        e for e in state.get("completed_tasks") or [] if str(e.get("date")) == today.isoformat()
    ]
    if not entries or not routine:
        return routine
    done = {(str(e.get("kind")), str(e.get("topic_id"))): e for e in entries}
    tasks = []
    seen = set()
    for task in routine[0].get("tasks") or []:
        key = (str(task.get("kind")), str(task.get("topic_id")))
        if key in done:
            task = {**task, "status": "completed"}
            seen.add(key)
        tasks.append(task)
    # Completed work must stay visible today even though the rebuilt
    # routine refilled its slot: prepend it, never lose the checkmark.
    missing = [
        {
            "topic_id": e.get("topic_id"),
            "subject": e.get("subject"),
            "subject_slug": e.get("subject_slug"),
            "title": e.get("title"),
            "kind": e.get("kind"),
            "minutes": int(e.get("minutes") or 0),
            "status": "completed",
            "reason": "Completed today",
        }
        for key, e in done.items()
        if key not in seen
    ]
    routine[0] = {**routine[0], "tasks": missing + tasks}
    return routine


def _payload(state: dict[str, Any], progress: dict[str, Any] | None = None) -> dict[str, Any]:
    # Routine <-> topper notes match: each topic carries its next
    # unfinished part (part_id/note_ids/part_minutes) for its routine.
    try:
        from core.revision.topper_parts import attach_parts_to_state

        state = attach_parts_to_state(state, progress)
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    topics = []
    for t in state.get("topics") or []:
        item = dict(t)
        item["status"] = loop.topic_status(float(t.get("score") or 0), int(t.get("answered") or 0))
        # Book chapter number from the catalog title match; topic-id
        # suffixes are sequence indexes (demo-math-1 is মুনাফা, book
        # chapter 2), never display them as chapter numbers.
        try:
            from core.curriculum.nctb_subjects import curriculum_chapter_number

            book_number = curriculum_chapter_number(
                state.get("class_level"), t.get("subject_slug") or t.get("subject"), t.get("title")
            )
            if book_number is not None:
                item["chapter_number"] = book_number
        except Exception as _exc:
            logging.getLogger(__name__).debug("suppressed: %s", _exc)
        item["priority"] = loop.priority(t, today, state.get("focus_subjects") or [])
        # Topics usually have no concept/chapter id: give the client the
        # exact subject+chapter+class params for topic-questions /
        # practice start so matching never guesses another subject.
        item["topic_questions_params"] = {
            "subject": t.get("subject_slug") or t.get("subject"),
            "chapter": t.get("title"),
            "class_level": state.get("class_level"),
            "limit": 20,
        }
        topics.append(item)
    topics.sort(key=lambda t: -t["priority"])

    # Weakness / gaps / revision-due / homework, from the same saved
    # topics routine+revision+practice read. Bands: weak <50,
    # improving 50-75, strong >75, <5 answered = not enough data.
    # Gaps = not-started chapters (never measured, never fake-weak).
    def _brief(t: dict[str, Any]) -> dict[str, Any]:
        return {
            "topic_id": t.get("id"),
            "subject": t.get("subject"),
            "subject_slug": t.get("subject_slug"),
            "title": t.get("title"),
            "score": t.get("score"),
            "status": t.get("status"),
            "mark": t.get("mark"),
            "revision_due": t.get("revision_due"),
            "score_delta": t.get("score_delta"),
            "homework_due": t.get("homework_due"),
        }

    weak_topics = [_brief(t) for t in topics if t.get("status") == "weak"]
    gap_topics = [
        _brief(t)
        for t in topics
        if t.get("mark") == "not_started" and not int(t.get("answered") or 0)
    ]
    due_topics = [
        _brief(t)
        for t in topics
        if t.get("revision_due") and str(t["revision_due"]) <= today.isoformat()
    ]
    due_topics.sort(key=lambda t: str(t.get("revision_due")))
    # Homework target: weakest measured chapter first, else first gap.
    homework_target: dict[str, Any] | None = (
        weak_topics[0] if weak_topics else gap_topics[0] if gap_topics else None
    )
    scored_topics = [t for t in topics if int(t.get("answered") or 0) > 0]
    # Progress = quality, signed: overall is the mean measured topic
    # score; delta is the mean signed change from the latest attempts,
    # so weak work shows negative and strong work shows positive.
    overall_quality = (
        round(sum(float(t.get("score") or 0) for t in scored_topics) / len(scored_topics), 1)
        if scored_topics
        else None
    )
    deltas = [float(t["score_delta"]) for t in scored_topics if t.get("score_delta") is not None]
    insights = {
        "overall_quality": overall_quality,
        "quality_delta": round(sum(deltas) / len(deltas), 1) if deltas else None,
        "homework_due": [_brief(t) for t in topics if t.get("homework_due")][:10],
        "weak_topics": weak_topics[:10],
        "gap_topics": gap_topics[:10],
        "revision_due": due_topics[:20],
        "revision_due_count": len(due_topics),
        "homework_target": homework_target,
        "bands": {
            "weak": sum(1 for t in topics if t.get("status") == "weak"),
            "improving": sum(1 for t in topics if t.get("status") == "improving"),
            "strong": sum(1 for t in topics if t.get("status") == "strong"),
            "not_enough_data": sum(1 for t in topics if t.get("status") == "not_enough_data"),
            "gaps": len(gap_topics),
        },
    }
    from core.planner.calendar_bd import day_info, institution_for

    routine = _routine_with_completion(state, today)
    return {
        "setup": {
            **{
                k: state.get(k)
                for k in (
                    "class_level",
                    "exam_date",
                    "daily_hours",
                    "focus_subjects",
                    "group",
                    "admission_candidate",
                    "target_track",
                    "target_university",
                )
            },
            "selected_subject_slugs": state.get("selected_subject_slugs")
            or sorted({t["subject_slug"] for t in topics if t.get("subject_slug")}),
            "selected_subject_names": state.get("selected_subject_names")
            or sorted({t["subject"] for t in topics if t.get("subject")}),
            "routine_mixture": state.get("routine_mixture"),
            "institution": institution_for(
                state.get("class_level"), bool(state.get("admission_candidate"))
            ),
            "today_calendar": day_info(
                today, state.get("class_level"), bool(state.get("admission_candidate"))
            ),
        },
        "topics": topics,
        "insights": insights,
        "routine": routine,
        "today_completion": _today_completion(state, routine, today),
        "scoring": {
            "formula": "new score = 70% old + 30% latest attempt",
            "bands": {"weak": "<50", "improving": "50-75", "strong": ">75"},
            "min_questions": loop.MIN_QUESTIONS_FOR_SCORE,
            "revision_ladder_days": list(loop.REVISION_LADDER_DAYS),
            "signals": ["quiz result", "answer time", "revision result"],
        },
    }


@router.put("/students/{student_id}/study-loop/setup")
async def put_setup(
    student_id: uuid.UUID,
    payload: SetupIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    """Setup in under 2 minutes: syllabus marks, exam, hours, focus (max 2).
    Re-setup preserves measured scores for topics that still exist."""
    await _guard(current_user, student_id, db)
    row = await _settings(db, student_id, create=True)
    if row is None:
        raise HTTPException(status_code=500, detail="settings unavailable")
    old = {t["id"]: t for t in (_state(row) or {}).get("topics") or []}

    # Also match by normalized subject+title so re-setup with regenerated
    # ids preserves scores instead of duplicating topics.
    def _key(subject: str, title: str) -> str:
        return " ".join(f"{subject} {title}".lower().split())

    old_by_key = {
        _key(str(t.get("subject", "")), str(t.get("title", ""))): t
        for t in (_state(row) or {}).get("topics") or []
    }
    topics = []
    seen: set[str] = set()
    for t in payload.topics:
        k = _key(t.subject, t.title)
        if t.id in seen or k in seen:
            continue  # duplicate topic line: one topic, one score
        seen.add(t.id)
        seen.add(k)
        prev = old.get(t.id) or old_by_key.get(k, {})
        # Re-setup must never regress a mark: payload defaults
        # (not_started/shaky) used to overwrite a studied "done" or a
        # measured-strong topic, resurrecting it in the study pool and
        # pending checks. Keep the stronger of old/new; measured strong
        # always clears shaky.
        _rank = {"not_started": 0, "shaky": 1, "done": 2}
        prev_mark = str(prev.get("mark") or "")
        effective_mark = prev_mark if _rank.get(prev_mark, 0) > _rank[t.mark] else t.mark
        if (
            int(prev.get("answered") or 0) >= loop.MIN_QUESTIONS_FOR_SCORE
            and float(prev.get("score") or 0) > 75
        ):
            effective_mark = "done"
        topics.append(
            {
                **t.model_dump(),
                "mark": effective_mark,
                "score": prev.get("score")
                if prev.get("score") is not None
                else loop.SEED_SCORE[effective_mark],
                "answered": prev.get("answered", 0),
                "correct": prev.get("correct", 0),
                "revision_due": prev.get("revision_due"),
                "revision_step": prev.get("revision_step", 0),
                "last_studied": prev.get("last_studied"),
                "last_attempt_date": prev.get("last_attempt_date"),
                "last_attempt_score": prev.get("last_attempt_score"),
                "last_attempt_kind": prev.get("last_attempt_kind"),
                "previous_score": prev.get("previous_score"),
                "score_delta": prev.get("score_delta"),
                "homework_due": prev.get("homework_due"),
                "homework_reason": prev.get("homework_reason"),
                "status": prev.get("status"),
                "chapter_id": t.chapter_id or prev.get("chapter_id"),
                "concept_id": t.concept_id or prev.get("concept_id"),
            }
        )
    if payload.exam_date < datetime.now(ZoneInfo("Asia/Dhaka")).date():
        raise HTTPException(
            status_code=422,
            detail={"code": "EXAM_DATE_PAST", "message": "Exam date is in the past."},
        )
    state = {
        "processed_quiz_attempts": (_state(row) or {}).get("processed_quiz_attempts") or [],
        "class_level": payload.class_level,
        "exam_date": payload.exam_date.isoformat(),
        "daily_hours": min(
            payload.daily_hours,
            12.0 if (payload.admission_candidate or payload.class_level >= 13) else 8.0,
        ),
        "focus_subjects": list(dict.fromkeys(payload.focus_subjects))[:2],
        "group": payload.group or (_state(row) or {}).get("group"),
        "admission_candidate": bool(payload.admission_candidate or payload.class_level == 13),
        "target_track": payload.target_track,
        "target_university": payload.target_university,
        "topics": topics,
        # Shaky subjects get a 5-question check before trusting the guess.
        # Only still-shaky, unmeasured topics need the 5-question check.
        "pending_checks": sorted(
            {t["subject"] for t in topics if t["mark"] == "shaky" and not t.get("answered")}
        ),
    }
    if getattr(current_user, "is_demo", False):
        # Shared judges' demo: show the rebuilt routine, never persist a
        # thin setup that would collapse the next judge's home path.
        return {**_payload(state, _part_progress(row)), "is_demo_sample": True, "stored": False}
    # Persist class + onboarding on the user row too: admin class column,
    # login response and first-login wizard gating all read these, and
    # they stayed null/false forever when only the JSONB state was saved.
    if current_user.id == student_id:
        current_user.class_level = payload.class_level
        current_user.onboarding_completed = True
    # Keep the family StudentProfile in sync too: Buddy/parent/planner
    # read class+group from it, and a stale register-time class there
    # made Buddy answer Class 8 after a Class 9-10 setup.
    try:
        from core.families.models import StudentProfile

        prof = (
            await db.execute(select(StudentProfile).where(StudentProfile.user_id == student_id))
        ).scalar_one_or_none()
        if prof is not None:
            prof.class_level = payload.class_level
            if payload.group:
                prof.group = payload.group
    except Exception as _exc:
        logging.getLogger(__name__).debug("profile class sync skipped: %s", _exc)
    await _save(db, row, state)
    return _payload(state, _part_progress(row))


def _demo_sample_state() -> dict[str, Any]:
    """Judges' demo routine: multi-subject sample, never written to DB.

    The shared demo account may have no setup, or a thin one-topic setup
    left by an earlier test — either collapsed the home path to a single
    120-minute block. The demo must always show the real cycle: several
    subjects, study/revision/quiz nodes, part-matched minutes.
    """
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    # (slug, subject, title, mark, score, book chapter number) — every
    # title is a real Class 8 NCTB chapter with its book number, so
    # Syllabus Status, notes and quizzes all point at the same chapter.
    seed = [
        ("math", "গণিত", "প্যাটার্ন", "shaky", 42.0, 1),
        ("math", "গণিত", "মুনাফা", "not_started", 30.0, 2),
        ("science", "বিজ্ঞান", "পৃথিবী ও মহাকর্ষ", "shaky", 45.0, 7),
        ("science", "বিজ্ঞান", "খাদ্য ও পুষ্টি", "done", 70.0, 13),
        ("bangla", "বাংলা", "বাংলা ব্যাকরণ: ধ্বনি ও বর্ণ", "done", 72.0, 10),
        ("english", "English", "Grammar: Tenses & Voice", "shaky", 44.0, 8),
        ("ict", "তথ্য ও যোগাযোগ প্রযুক্তি", "কম্পিউটার নেটওয়ার্ক", "not_started", 30.0, 2),
        ("bgs", "বাংলাদেশ ও বিশ্বপরিচয়", "মুক্তিযুদ্ধ", "done", 68.0, 2),
    ]
    topics = [
        {
            "id": f"demo-{slug}-{chapter_number}",
            "chapter_number": chapter_number,
            "subject": subject,
            "subject_slug": slug,
            "title": title,
            "mark": mark,
            "exam_importance": 1.2,
            "chapter_id": None,
            "concept_id": None,
            "score": score,
            "answered": 5 if mark != "not_started" else 0,
            "correct": 2 if mark == "shaky" else 4 if mark == "done" else 0,
            "revision_due": today.isoformat() if mark == "done" else None,
            "revision_step": 1 if mark == "done" else 0,
            "last_studied": (today - timedelta(days=7)).isoformat() if mark == "done" else None,
            "score_delta": 6.5 if mark == "done" else -4.0 if mark == "shaky" else None,
            "homework_due": (today + timedelta(days=1)).isoformat() if mark == "shaky" else None,
        }
        for slug, subject, title, mark, score, chapter_number in seed
    ]
    return {
        "class_level": 8,
        "exam_date": (today + timedelta(days=59)).isoformat(),
        "daily_hours": 2.0,
        "focus_subjects": ["গণিত", "বিজ্ঞান"],
        "group": "not_applicable",
        "admission_candidate": False,
        "target_track": None,
        "target_university": None,
        "topics": topics,
        "pending_checks": [],
        # Demo-only completion ledger so Parent/Today show a realistic
        # sample (labelled demo, never stored, no real user data):
        # 3 sessions done today, 5-day streak.
        "completed_tasks": [
            {
                "date": (today - timedelta(days=offset)).isoformat(),
                "kind": kind,
                "topic_id": topic_id,
                "subject": subject,
                "subject_slug": slug,
                "title": title,
                "minutes": minutes,
            }
            for offset, kind, topic_id, subject, slug, title, minutes in [
                (0, "study", "demo-science-13", "বিজ্ঞান", "science", "খাদ্য ও পুষ্টি", 30),
                (0, "quiz", "demo-bangla-10", "বাংলা", "bangla", "বাংলা ব্যাকরণ: ধ্বনি ও বর্ণ", 15),
                (0, "revision", "demo-bgs-2", "বাংলাদেশ ও বিশ্বপরিচয়", "bgs", "মুক্তিযুদ্ধ", 15),
                (1, "study", "demo-math-1", "গণিত", "math", "প্যাটার্ন", 45),
                (2, "study", "demo-science-7", "বিজ্ঞান", "science", "পৃথিবী ও মহাকর্ষ", 40),
                (3, "quiz", "demo-english-8", "English", "english", "Grammar: Tenses & Voice", 20),
                (4, "study", "demo-bangla-10", "বাংলা", "bangla", "বাংলা ব্যাকরণ: ধ্বনি ও বর্ণ", 35),
            ]
        ],
    }


def _is_thin_demo_state(state: dict[str, Any] | None) -> bool:
    topics = (state or {}).get("topics") or []
    subjects = {t.get("subject") for t in topics if t.get("subject")}
    return len(topics) < 8 or len(subjects) < 4


class ProfileIn(BaseModel):
    model_config = ConfigDict(populate_by_name=True)
    # Aliases: clients sending display_name/daily_study_hours were
    # silently ignored (stored=true, nothing changed).
    name: str | None = Field(
        default=None,
        min_length=1,
        max_length=120,
        validation_alias=AliasChoices("name", "display_name"),
    )
    group: Literal["science", "commerce", "arts", "not_applicable"] | None = None
    exam_date: date | None = None
    daily_hours: float | None = Field(
        default=None,
        ge=0.5,
        le=12,
        validation_alias=AliasChoices("daily_hours", "daily_study_hours"),
    )
    focus_subjects: list[str] | None = Field(default=None, max_length=2)


@router.patch("/students/{student_id}/profile")
async def patch_profile(
    student_id: uuid.UUID,
    payload: ProfileIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    """Profile edits: name, group, exam target, daily hours, focus (max 2)."""
    await _guard(current_user, student_id, db)
    if payload.exam_date and payload.exam_date < datetime.now(ZoneInfo("Asia/Dhaka")).date():
        raise HTTPException(
            status_code=422,
            detail={"code": "EXAM_DATE_PAST", "message": "Exam date is in the past."},
        )
    if getattr(current_user, "is_demo", False):
        return {"stored": False, "is_demo_sample": True, **payload.model_dump(exclude_none=True)}
    if payload.name and current_user.id == student_id:
        current_user.display_name = payload.name.strip()
    row = await _settings(db, student_id, create=True)
    if row is None:
        raise HTTPException(status_code=500, detail="settings unavailable")
    state = dict(_state(row) or {})
    # Persist even before setup exists: profile edits made first were
    # silently dropped (only the name commit survived).
    for k in ("group", "daily_hours"):
        v = getattr(payload, k)
        if v is not None:
            state[k] = v
    if payload.exam_date:
        state["exam_date"] = payload.exam_date.isoformat()
    if payload.focus_subjects is not None:
        state["focus_subjects"] = list(dict.fromkeys(payload.focus_subjects))[:2]
    if _is_setup(state):
        state.pop("profile_only", None)
    elif state:
        state["profile_only"] = True
    if state:
        await _save(db, row, state)
    else:
        await db.commit()
    return {
        "stored": True,
        "name": current_user.display_name,
        "group": state.get("group"),
        "exam_date": state.get("exam_date"),
        "daily_hours": state.get("daily_hours"),
        "focus_subjects": state.get("focus_subjects") or [],
    }


@router.get("/students/{student_id}/study-loop")
async def get_loop(
    student_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    await _guard(current_user, student_id, db)
    row = await _settings(db, student_id)
    state = _state(row)
    if getattr(current_user, "is_demo", False) and _is_thin_demo_state(state):
        return {**_payload(_demo_sample_state(), {}), "is_demo_sample": True, "stored": False}
    if not _is_setup(state):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "STUDY_LOOP_NOT_SETUP", "message": "Study loop setup not done yet."},
        )
    # Existing students (saved before mixtures): generate + persist
    # the saved mixture/selection on first read, not just on re-setup.
    if row is not None and not getattr(current_user, "is_demo", False):
        from core.planner.routine_mixtures import mixture_for_state

        today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
        current = mixture_for_state(state, today)
        if current and state.get("routine_mixture") != current:
            state = {**state, "routine_mixture": current}
            await _save(db, row, state)
    return _payload(state, _part_progress(row))


@router.post("/students/{student_id}/study-loop/attempts")
async def post_attempt(
    student_id: uuid.UUID,
    payload: AttemptIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    """Measure -> score -> rebuilt routine in the response."""
    await _guard(current_user, student_id, db)
    row = await _settings(db, student_id)
    state = _state(row)
    if not _is_setup(state) or row is None:
        raise HTTPException(
            status_code=404, detail={"code": "STUDY_LOOP_NOT_SETUP", "message": "Do setup first."}
        )
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    if getattr(current_user, "is_demo", False):
        # Demo sample: apply the attempt to the sample state and return
        # the rebuilt loop (finished revision leaves the due queue and
        # moves box), but never write scores/mistakes to the shared
        # account. Returning the unchanged state left finished reviews
        # due forever in the demo.
        demo_state = (
            state if _is_setup(state) and not _is_thin_demo_state(state) else _demo_sample_state()
        )
        questions = [q.model_dump() for q in payload.questions]
        topics = [
            loop.apply_attempt(t, questions, payload.kind, today)
            if t["id"] == payload.topic_id
            else t
            for t in demo_state.get("topics") or []
        ]
        if not any(t["id"] == payload.topic_id for t in topics):
            raise HTTPException(
                status_code=404,
                detail={"code": "TOPIC_NOT_FOUND", "message": "Topic not in syllabus setup."},
            )
        return {
            **_payload({**demo_state, "topics": topics}, {}),
            "is_demo_sample": True,
            "stored": False,
        }
    if payload.attempt_id and payload.attempt_id in (state.get("processed_quiz_attempts") or []):
        return _payload(state, _part_progress(row))  # already counted (backend grading or retry)
    found = False
    questions = []
    for q in payload.questions:
        item = q.model_dump()
        # Ignore idle time: cap at 3x expected so a phone break is not a
        # slow-answer penalty beyond the small >1.5x rule.
        if item.get("seconds") and item.get("expected_seconds"):
            item["seconds"] = min(item["seconds"], 3 * item["expected_seconds"])
        questions.append(item)
    topics = []
    for t in state.get("topics") or []:
        if t["id"] == payload.topic_id:
            found = True
            t = loop.apply_attempt(t, questions, payload.kind, today)
        topics.append(t)
    if not found:
        raise HTTPException(
            status_code=404,
            detail={"code": "TOPIC_NOT_FOUND", "message": "Topic not in syllabus setup."},
        )
    state = {**state, "topics": topics}
    if payload.attempt_id:
        state["processed_quiz_attempts"] = (
            list(state.get("processed_quiz_attempts") or []) + [payload.attempt_id]
        )[-50:]
    if payload.kind == "check":
        subj = next(t["subject"] for t in topics if t["id"] == payload.topic_id)
        state["pending_checks"] = [s for s in state.get("pending_checks") or [] if s != subj]
    topic = next(t for t in topics if t["id"] == payload.topic_id)
    if payload.kind in ("quiz", "revision"):
        state = _record_completion(state, topic, payload.kind, payload.minutes, today)
    mistakes = collect_mistakes((row.ai_adjustments or {}).get(MISTAKES_KEY), payload, topic, today)
    await _save(db, row, state, mistakes=mistakes)
    return _payload(state, _part_progress(row))


@router.post("/students/{student_id}/study-loop/studied")
async def post_studied(
    student_id: uuid.UUID,
    payload: StudiedIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    """Mark studied -> revision scheduled +7/+16/+30/+45, routine rebuilt."""
    await _guard(current_user, student_id, db)
    row = await _settings(db, student_id)
    state = _state(row)
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    if getattr(current_user, "is_demo", False):
        # Shared judges' demo: marking studied must never persist into
        # the shared account (setup/profile/attempts already guard
        # this; /studied was the hole that polluted the next judge).
        demo_state = (
            state if _is_setup(state) and not _is_thin_demo_state(state) else _demo_sample_state()
        )
        topics = [
            loop.mark_studied(t, today) if t["id"] == payload.topic_id else t
            for t in demo_state.get("topics") or []
        ]
        if not any(t["id"] == payload.topic_id for t in topics):
            raise HTTPException(
                status_code=404,
                detail={"code": "TOPIC_NOT_FOUND", "message": "Topic not in syllabus setup."},
            )
        return {
            **_payload({**demo_state, "topics": topics}, {}),
            "is_demo_sample": True,
            "stored": False,
        }
    if not _is_setup(state) or row is None:
        raise HTTPException(
            status_code=404, detail={"code": "STUDY_LOOP_NOT_SETUP", "message": "Do setup first."}
        )
    topics, found, done_topic = [], False, None
    for t in state.get("topics") or []:
        if t["id"] == payload.topic_id:
            found = True
            if payload.mark is not None:
                # Syllabus Status toggle: persist mark server-side so a
                # reload/backend fetch cannot revert it (audit P1-3).
                t = {**t, "mark": payload.mark}
                if payload.mark == "done":
                    t = loop.mark_studied(t, today)
            else:
                t = loop.mark_studied(t, today)
                done_topic = t
        topics.append(t)
    if not found:
        raise HTTPException(
            status_code=404,
            detail={"code": "TOPIC_NOT_FOUND", "message": "Topic not in syllabus setup."},
        )
    state = {**state, "topics": topics}
    if done_topic is not None:
        state = _record_completion(
            state, done_topic, payload.kind or "study", payload.minutes, today
        )
    await _save(db, row, state)
    return _payload(state, _part_progress(row))
