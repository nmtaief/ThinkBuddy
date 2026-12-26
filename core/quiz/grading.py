"""Server-Side Auto-Grading & Learning Signal Authority (core/quiz/grading.py).

Per docs/03_DATA_MODEL.md §4, §6 and docs/05_SECURE_QUIZ.md:
- Strictly queries `question_keys` inside this service only.
- Evaluates MCQ and short answers.
- Queues broad answers for rubric review.
- Writes `learning_signals` records with ON CONFLICT DO NOTHING idempotency.
- Applies reduced mastery weight for unverified devices (0.7x) and recycled items (0.7x).
"""

from __future__ import annotations

import logging
import re
import unicodedata
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from core.quiz.models import (
    AttemptItem,
    BroadSubmission,
    LearningSignal,
    Question,
    QuestionKey,
    QuizAttempt,
)

logger = logging.getLogger("thinkbuddy.quiz.grading")


BN_DIGIT_MAP = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
ZERO_WIDTH_CHARS = re.compile(r"[\u200b\u200c\u200d\ufeff\u00a0]")


def normalize_bangla_text(text: str | None) -> str:
    """Normalize Bangla and English text for fair and robust short answer grading."""
    if not text:
        return ""
    s = unicodedata.normalize("NFC", str(text))
    s = ZERO_WIDTH_CHARS.sub("", s)
    s = s.translate(BN_DIGIT_MAP)
    return " ".join(s.strip().lower().split())


class QuizGradingService:
    """Server-side authority for grading attempts and emitting learning signals."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db

    async def grade_item(
        self,
        item: AttemptItem,
        response: dict[str, Any],
        time_spent_ms: int,
    ) -> bool:
        """Grade a single item response against the isolated question key."""
        item.answered_at = datetime.now(UTC)
        item.response = response
        item.time_spent_ms = time_spent_ms

        # Fetch isolated key + question in one round trip (the question
        # row also carries options/explanation/rubric for the practice
        # feedback below, so showing the correct option costs no extra
        # Neon round trip on the answer path).
        row = (
            await self.db.execute(
                select(QuestionKey, Question)
                .join(Question, Question.id == QuestionKey.question_id, isouter=True)
                .where(QuestionKey.question_id == item.question_id)
            )
        ).first()
        q_key = row[0] if row else None
        question = row[1] if row else None
        if not q_key:
            logger.warning("No question key found for question %s", item.question_id)
            item.is_correct = False
            item.points = 0.0
            item._feedback = {}  # type: ignore[attr-defined]
            return False
        q_type = (question.type if question else None) or "mcq"
        # Transient (never persisted): service surfaces this only in
        # practice mode, only after the item is answered.
        correct_text = (
            next(
                (
                    o.get("text")
                    for o in ((question.options if question else None) or [])
                    if question and o.get("id") == q_key.correct_option_id
                ),
                None,
            )
            or q_key.correct_text
        )
        raw_expl = q_key.explanation or (question.explanation if question else None) or {}
        rubric = (question.rubric or {}) if question else {}
        from core.quiz.topic_bank import generic_explanation

        item._feedback = {  # type: ignore[attr-defined]
            "correct_option_id": q_key.correct_option_id,
            "correct_answer_text": correct_text,
            "explanation": generic_explanation(
                raw_expl.get("text") if isinstance(raw_expl, dict) else str(raw_expl),
                correct_answer=correct_text,
                chapter=rubric.get("chapter"),
                subject=rubric.get("subject"),
                language=question.language if question else None,
            ),
        }

        is_correct = False
        if q_type == "mcq":
            selected_opt = str(response.get("selected_option_id", "")).strip()
            # Must match correct_option_id (or correct_text if option was text-based)
            is_correct = False
            if (
                q_key.correct_option_id
                and selected_opt == str(q_key.correct_option_id).strip()
                or q_key.correct_text
                and selected_opt == str(q_key.correct_text).strip()
            ):
                is_correct = True
        elif q_type == "short":
            norm_student = normalize_bangla_text(response.get("text"))
            accepted = [normalize_bangla_text(q_key.correct_text)]
            if q_key.accepted_answers:
                accepted.extend([normalize_bangla_text(a) for a in q_key.accepted_answers if a])
            is_correct = any(norm_student == acc for acc in accepted if acc)
        elif q_type == "broad":
            # Broad subjective answer: queue broad submission
            submission = BroadSubmission(
                attempt_item_id=item.id,
                text=response.get("text"),
                image_uris=response.get("image_uris", []),
                ai_feedback={},
                status="ai_reviewed",
            )
            self.db.add(submission)
            is_correct = False  # Pending evaluation

        item.is_correct = is_correct
        max_points = 0.7 if getattr(item, "is_recycled", False) else 1.0
        item.points = max_points if is_correct else 0.0

        return is_correct

    async def finalize_and_emit_signals(self, attempt: QuizAttempt) -> float:
        """Compute final score, update attempt, and write learning signals with ON CONFLICT DO NOTHING.

        Batched: one items query + one questions query + one bulk signal
        insert. The old per-item queries (~35 Neon round trips at ~0.85s)
        pushed submit past the gateway timeout, so a graded attempt
        surfaced to the student as a 500.
        """
        items_res = await self.db.execute(
            select(AttemptItem).where(AttemptItem.attempt_id == attempt.id)
        )
        items = list(items_res.scalars().all())

        if not items:
            attempt.score = 0.0
            return 0.0

        total_points = sum(it.points for it in items)
        max_possible = sum(0.7 if getattr(it, "is_recycled", False) else 1.0 for it in items)
        final_score = round((total_points / max_possible) * 100.0, 1) if max_possible > 0 else 0.0
        attempt.score = final_score

        raw_weight = getattr(attempt, "mastery_weight", 1.0)
        device_mult = 0.7 if getattr(attempt, "unverified_device", False) else 1.0
        device_mult = min(device_mult, raw_weight)

        q_res = await self.db.execute(
            select(Question).where(Question.id.in_([it.question_id for it in items]))
        )
        questions = {q.id: q for q in q_res.scalars().all()}
        await self._resolve_chapter_ids(questions)

        now = datetime.now(UTC)
        signal_rows: list[dict[str, Any]] = []
        for it in items:
            q = questions.get(it.question_id)
            if q is None:
                continue
            recycled_mult = 0.7 if getattr(it, "is_recycled", False) else 1.0
            # Correct signal (score must propagate to Progress, not only
            # mistakes): practice/assessed source names mastery understands.
            if it.is_correct is True:
                signal_rows.append(
                    {
                        "id": uuid.uuid4(),
                        "student_id": attempt.student_id,
                        "source": "practice_correct"
                        if attempt.mode == "practice"
                        else "quiz_correct",
                        "chapter_id": q.chapter_id,
                        "concept_id": q.concept_id,
                        "weight": round(1.0 * device_mult * recycled_mult, 2),
                        "ref_id": str(it.id),
                        "at": now,
                    }
                )
            if it.is_correct is False:
                signal_rows.append(
                    {
                        "id": uuid.uuid4(),
                        "student_id": attempt.student_id,
                        "source": "practice_wrong" if attempt.mode == "practice" else "quiz_wrong",
                        "chapter_id": q.chapter_id,
                        "concept_id": q.concept_id,
                        "weight": round(1.0 * device_mult * recycled_mult, 2),
                        "ref_id": str(it.id),
                        "at": now,
                    }
                )
            if it.time_spent_ms > 90000:
                signal_rows.append(
                    {
                        "id": uuid.uuid4(),
                        "student_id": attempt.student_id,
                        "source": "quiz_slow",
                        "chapter_id": q.chapter_id,
                        "concept_id": q.concept_id,
                        "weight": round(0.5 * device_mult * recycled_mult, 2),
                        "ref_id": str(it.id),
                        "at": now,
                    }
                )
        if signal_rows:
            await self.db.execute(
                pg_insert(LearningSignal)
                .values(signal_rows)
                .on_conflict_do_nothing(index_elements=["student_id", "source", "ref_id"])
            )
        await self.db.flush()
        await self._record_progress_daily(attempt, items)
        await self._propagate_to_study_loop(attempt, items, questions)
        try:
            from core.progress.service import ProgressService

            await ProgressService(self.db).recompute_student_mastery(attempt.student_id)
        except Exception:  # mastery recompute must not fail grading
            logger.exception("mastery recompute after quiz failed")
        return final_score

    async def _resolve_chapter_ids(self, questions: dict) -> None:
        """Backfill chapter_id from rubric subject/chapter/class.

        Bank rows are rubric-only; without a chapter_id their learning
        signals are skipped by mastery recompute, so quiz results did
        not propagate to progress. Match Book by normalized subject
        variants + class, then Chapter by title tokens; leave NULL when
        ambiguous (read-side signal grouping still covers progress).
        """
        try:
            from core.curriculum.models import Book, Chapter
            from core.quiz.topic_bank import chapter_tokens, subject_slugs

            cache: dict[tuple[str, str, str], Any] = {}
            for q in questions.values():
                if q.chapter_id:
                    continue
                rubric = q.rubric or {}
                subject = str(rubric.get("subject") or "")
                chapter = str(rubric.get("chapter") or "")
                class_raw = str(rubric.get("class_level") or "")
                key = (subject, chapter, class_raw)
                if key in cache:
                    q.chapter_id = cache[key]
                    continue
                slugs = subject_slugs(subject)
                tokens = chapter_tokens(chapter)
                resolved = None
                if slugs and tokens:
                    class_level = None
                    for part in class_raw.replace("-", " ").split():
                        if part.isdigit():
                            class_level = int(part)
                            break
                    # Title check in Python: token overlap, unique best.
                    title_stmt = (
                        select(Chapter.id, Chapter.title)
                        .join(Book, Chapter.book_id == Book.id)
                        .where(func.lower(Book.subject).in_(slugs))
                    )
                    if class_level:
                        title_stmt = title_stmt.where(Book.class_level == class_level)
                    scored: list[tuple[int, Any]] = []
                    for chapter_id, title in (await self.db.execute(title_stmt)).all():
                        title_tokens = set(chapter_tokens(str(title or "")))
                        score = len(set(tokens) & title_tokens)
                        if score:
                            scored.append((score, chapter_id))
                    if scored:
                        scored.sort(key=lambda item: -item[0])
                        if len(scored) == 1 or scored[0][0] > scored[1][0]:
                            resolved = scored[0][1]
                cache[key] = resolved
                q.chapter_id = resolved
        except Exception:
            logger.exception("chapter_id resolution from rubric failed")

    async def _record_progress_daily(self, attempt: QuizAttempt, items: list) -> None:
        """Upsert today's ProgressDaily from submitted attempts (idempotent).

        History read ProgressDaily only and nothing wrote it on quiz
        submit, so /progress/history stayed empty. Recomputing the day
        from attempts makes re-finalize safe (no double count).
        """
        try:
            from core.progress.models import ProgressDaily
            from core.quiz.models import QuizAttempt as _Attempt

            day = (attempt.submitted_at or datetime.now(UTC)).date()
            rows = (
                (
                    await self.db.execute(
                        select(_Attempt).where(
                            _Attempt.student_id == attempt.student_id,
                            _Attempt.submitted_at.is_not(None),
                            _Attempt.score.is_not(None),
                        )
                    )
                )
                .scalars()
                .all()
            )
            scores = [
                float(row.score or 0.0) / 100.0
                for row in rows
                if row.submitted_at and row.submitted_at.date() == day
            ]
            if attempt.score is not None and float(attempt.score) / 100.0 not in scores:
                scores.append(float(attempt.score) / 100.0)
            minutes = int(sum((it.time_spent_ms or 0) for it in items) / 60000)
            existing = (
                (
                    await self.db.execute(
                        select(ProgressDaily).where(
                            ProgressDaily.student_id == attempt.student_id,
                            ProgressDaily.date == day,
                        )
                    )
                )
                .scalars()
                .first()
            )
            quiz_avg = round(sum(scores) / len(scores), 4) if scores else None
            now = datetime.now(UTC)
            if existing is None:
                self.db.add(
                    ProgressDaily(
                        id=uuid.uuid4(),
                        student_id=attempt.student_id,
                        date=day,
                        minutes=minutes,
                        tasks_done=0,
                        tasks_total=0,
                        quiz_avg=quiz_avg,
                        streak=0,
                        created_at=now,
                        updated_at=now,
                    )
                )
            else:
                existing.quiz_avg = quiz_avg
                existing.minutes = max(existing.minutes or 0, minutes)
                existing.updated_at = now
            await self.db.flush()
        except Exception:
            logger.exception("progress_daily record after quiz failed")

    async def _propagate_to_study_loop(
        self, attempt: QuizAttempt, items: list, questions: dict | None = None
    ) -> None:
        """Quiz -> Study Loop topic score (70/30) -> rebuilt routine.
        Matches topics by concept_id, chapter_id, or normalized title;
        idempotent per attempt so re-submit never double-counts."""
        try:
            from datetime import date as _date

            from core.planner import study_loop as loop
            from core.planner.models import StudentStudySettings
            from core.planner.study_loop_router import STATE_KEY

            row = (
                await self.db.execute(
                    select(StudentStudySettings).where(
                        StudentStudySettings.student_id == attempt.student_id
                    )
                )
            ).scalar_one_or_none()
            if row is None:
                return
            state = dict((row.ai_adjustments or {}).get(STATE_KEY) or {})
            topics = list(state.get("topics") or [])
            if not topics:
                return
            processed = list(state.get("processed_quiz_attempts") or [])
            if str(attempt.id) in processed:
                return
            if questions is None:
                q_res = await self.db.execute(
                    select(Question).where(Question.id.in_([it.question_id for it in items]))
                )
                questions = {q.id: q for q in q_res.scalars().all()}
            from core.quiz.topic_bank import chapter_tokens, subject_slugs

            by_topic: dict[str, list[dict[str, Any]]] = {}
            for it in items:
                q = questions.get(it.question_id)
                if q is None:
                    continue
                match = None
                for t in topics:
                    if q.concept_id and t.get("concept_id") == q.concept_id:
                        match = t
                        break
                    if q.chapter_id and str(t.get("chapter_id") or "") == str(q.chapter_id):
                        match = t
                        break
                    if q.concept_id and str(t.get("id", "")).lower() == str(q.concept_id).lower():
                        match = t
                        break
                    if q.concept_id:

                        def _norm(x: object) -> str:
                            return re.sub(
                                r"[^a-z0-9\u0980-\u09ff]+", " ", str(x or "").lower()
                            ).strip()

                        _c = _norm(q.concept_id)
                        if _c and (_c in _norm(t.get("title")) or _c in _norm(t.get("id"))):
                            match = t
                            break
                if match is None:
                    # Study-loop topics usually have NO concept/chapter id:
                    # match bank rubric subject + chapter against the topic
                    # subject + title. Subject must match exactly (never
                    # credit a topic from another subject's questions);
                    # chapter tokens must overlap when both sides name one.
                    rubric = q.rubric or {}
                    q_slugs = subject_slugs(str(rubric.get("subject") or ""))
                    q_tokens = set(chapter_tokens(str(rubric.get("chapter") or "")))
                    for t in topics:
                        t_slugs = subject_slugs(
                            str(t.get("subject_slug") or t.get("subject") or "")
                        )
                        if not q_slugs or not set(q_slugs) & set(t_slugs):
                            continue
                        t_tokens = set(chapter_tokens(str(t.get("title") or "")))
                        if q_tokens and t_tokens and not (q_tokens & t_tokens):
                            continue
                        match = t
                        break
                if match is None:
                    continue
                diff = (
                    "hard"
                    if (q.difficulty or 0.5) >= 0.75
                    else "easy"
                    if (q.difficulty or 0.5) <= 0.35
                    else "medium"
                )
                by_topic.setdefault(str(match["id"]), []).append(
                    {
                        "correct": bool(it.is_correct),
                        "difficulty": diff,
                        "seconds": (it.time_spent_ms or 0) / 1000.0,
                        "expected_seconds": 60,
                    }
                )
            if not by_topic:
                return
            today = _date.today()
            state["topics"] = [
                loop.apply_attempt(t, by_topic[str(t["id"])], "quiz", today)
                if str(t["id"]) in by_topic
                else t
                for t in topics
            ]
            processed.append(str(attempt.id))
            state["processed_quiz_attempts"] = processed[-50:]
            adjustments = dict(row.ai_adjustments or {})
            adjustments[STATE_KEY] = state
            row.ai_adjustments = adjustments
            await self.db.flush()
        except Exception:
            logger.exception("study loop propagation after quiz failed")
