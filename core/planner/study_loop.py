"""Study Loop v1 — deterministic scoring + routine (no AI in scoring).

Loop: set up -> study -> measure -> score each topic -> rebuild routine.
AI/DeepSeek only explains/teaches (Buddy chat); every number here is a fixed
formula so students/parents can trust and audit it.

Signals v1 ONLY: quiz results, answer time, revision dates/results.
Clarification-question signals are deliberately NOT used yet (topic tagging
in chat is not reliable enough); they neither help nor penalise.

Topic score (0-100):  new = 70% old + 30% latest attempt.
  <50 weak, 50-75 improving, >75 strong.
  Until >=5 answered questions: status "not_enough_data" (score still tracked).
Attempt score: difficulty-weighted correctness; hint/retry = partial credit
(0.5 of the question weight); slow (>1.5x expected, idle time ignored by
caller capping) lowers that question's credit by 10% only.
Routine priority: exam_importance x (100 - score)
  + focus-subject boost + overdue-revision boost.
Daily split: ~50% weak/new, ~30% revision, ~20% quiz.
Revision ladder after studying a topic: +1, +3, +7, +16 days.
Missed day: overdue work is spread over the next days (capped share/day),
never piled onto tomorrow. Last 14 days before exam: revision + mock focus.
Strong subjects still get a small weekly slot.
Every task carries a human reason line, e.g.
  "Trigonometry: 2 of 5 correct, revise today".
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, cast

REVISION_LADDER_DAYS = (1, 3, 7, 16)
MIN_QUESTIONS_FOR_SCORE = 5
FOCUS_BOOST = 25.0
OVERDUE_BOOST_PER_DAY = 8.0
OVERDUE_BOOST_CAP = 40.0
DAILY_SPLIT = {"study": 0.50, "revision": 0.30, "quiz": 0.20}
EXAM_FORTNIGHT_SPLIT = {"study": 0.15, "revision": 0.50, "quiz": 0.35}
# Initial score seed from the student's own setup mark (their guess).
SEED_SCORE = {"not_started": 30.0, "shaky": 45.0, "done": 70.0}
DIFFICULTY_WEIGHT = {"easy": 1.0, "medium": 1.5, "hard": 2.0}


def clamp(x: float, lo: float = 0.0, hi: float = 100.0) -> float:
    return max(lo, min(hi, x))


def attempt_score(questions: list[dict[str, Any]]) -> float:
    """0-100 for one attempt. Each q: correct, difficulty, seconds,
    expected_seconds, hint_used, retries. Idle time must be excluded by the
    caller (cap seconds at, say, 3x expected before sending)."""
    if not questions:
        return 0.0
    earned = total = 0.0
    for q in questions:
        w = DIFFICULTY_WEIGHT.get(str(q.get("difficulty", "medium")).lower(), 1.5)
        total += w
        if not q.get("correct"):
            continue
        credit = 1.0
        if q.get("hint_used") or int(q.get("retries") or 0) > 0:
            credit = 0.5  # partial credit, never zero for trying with help
        secs, exp = q.get("seconds"), q.get("expected_seconds")
        if secs and exp and float(exp) > 0 and float(secs) > 1.5 * float(exp):
            credit *= 0.9  # slow: small penalty only (could be a break)
        earned += w * credit
    return round(clamp(100.0 * earned / total) if total else 0.0, 1)


def update_topic_score(old: float | None, latest_attempt: float) -> float:
    """new = 70% old + 30% latest. First attempt seeds from itself blended
    with the setup guess handled by caller passing the seed as `old`."""
    if old is None:
        return round(clamp(latest_attempt), 1)
    return round(clamp(0.7 * old + 0.3 * latest_attempt), 1)


def topic_status(score: float, answered: int) -> str:
    if answered < MIN_QUESTIONS_FOR_SCORE:
        return "not_enough_data"
    if score < 50:
        return "weak"
    if score <= 75:
        return "improving"
    return "strong"


def next_revision_date(studied_on: date, step: int) -> date:
    """step 0..3 -> +1/+3/+7/+16 days; beyond ladder -> +16 again."""
    idx = min(max(step, 0), len(REVISION_LADDER_DAYS) - 1)
    return studied_on + timedelta(days=REVISION_LADDER_DAYS[idx])


def priority(topic: dict[str, Any], today: date, focus_subjects: list[str]) -> float:
    importance = float(topic.get("exam_importance") or 1.0)  # ~0.5..2.0
    score = float(cast(Any, topic.get("score")) if topic.get("score") is not None else 45.0)
    p = importance * (100.0 - score)
    if topic.get("subject") in focus_subjects:
        p += FOCUS_BOOST
    due = topic.get("revision_due")
    if due:
        overdue = (today - date.fromisoformat(str(due))).days
        if overdue > 0:
            p += min(OVERDUE_BOOST_CAP, overdue * OVERDUE_BOOST_PER_DAY)
    if topic.get("mark") == "not_started":
        p += 10.0
    return round(p, 1)


def reason_line(topic: dict[str, Any], kind: str, today: date) -> str:
    name = topic.get("title") or topic.get("topic") or "Topic"
    correct, answered = int(topic.get("correct") or 0), int(topic.get("answered") or 0)
    bits: list[str] = []
    if answered:
        bits.append(f"{correct} of {answered} correct")
    elif topic.get("mark") == "shaky":
        bits.append("marked shaky in setup")
    elif topic.get("mark") == "not_started":
        bits.append("not started yet")
    due = topic.get("revision_due")
    if kind == "revision" and due:
        overdue = (today - date.fromisoformat(str(due))).days
        bits.append("revise today" if overdue <= 0 else f"revision {overdue}d overdue")
    elif kind == "quiz":
        bits.append("check quiz to measure")
    elif kind == "study" and topic_status(float(topic.get("score") or 0), answered) == "weak":
        bits.append("weak topic first")
    return f"{name}: " + ", ".join(bits) if bits else str(name)


def _task(t: dict[str, Any], kind: str, mins: int, day: date, focus: list[str]) -> dict[str, Any]:
    return {
        "topic_id": t.get("id"),
        "subject": t.get("subject"),
        "subject_slug": t.get("subject_slug"),
        "title": t.get("title"),
        "kind": kind,
        "minutes": mins,
        "priority": priority(t, day, focus),
        "score": t.get("score"),
        "status": topic_status(float(t.get("score") or 0), int(t.get("answered") or 0)),
        "reason": reason_line(t, kind, day),
        # Topper part match: routine task = one part note.
        "part_id": t.get("part_id"),
        "part_title": t.get("part_title"),
        "part_index": t.get("part_index"),
        "part_count": t.get("part_count"),
        "note_ids": t.get("note_ids") or [],
        "part_minutes": t.get("part_minutes"),
        "broad_points": t.get("broad_points") or [],
    }


def _pick(
    topics: list[dict[str, Any]],
    minutes: int,
    kind: str,
    today: date,
    focus: list[str],
    used: set[str],
    per_task: int = 25,
    scheduled: dict[str, int] | None = None,
) -> list[dict[str, Any]]:
    tasks, left = [], minutes
    ranked = sorted(
        topics,
        key=lambda t: (
            -(priority(t, today, focus) - 35 * (scheduled or {}).get(str(t.get("id")), 0))
        ),
    )
    picked_subjects: dict[str, int] = {}
    while ranked and left > 0:
        ranked.sort(
            key=lambda t: (
                -(
                    priority(t, today, focus)
                    - 35 * (scheduled or {}).get(str(t.get("id")), 0)
                    - 30 * picked_subjects.get(str(t.get("subject")), 0)
                )
            )
        )
        t = ranked.pop(0)
        key = f"{kind}:{t.get('id')}"
        if key in used:
            continue
        used.add(key)
        picked_subjects[str(t.get("subject"))] = picked_subjects.get(str(t.get("subject")), 0) + 1
        want = int(t.get("part_minutes") or per_task) if kind == "study" else per_task
        mins = min(max(per_task, want), left) if kind == "study" else min(per_task, left)
        left -= mins
        tasks.append(_task(t, kind, mins, today, focus))
    return tasks


def _paired_quiz(
    study_tasks: list[dict[str, Any]],
    topics_by_id: dict[str, Any],
    minutes: int,
    day: date,
    focus: list[str],
    used: set[str],
) -> tuple[list[dict[str, Any]], int]:
    """Quiz budget split across today's study topics, in study order.

    পড়বো → কুইজ দিব: every study chapter/part gets its own quiz right
    after it, same topic/part, instead of all quizzes bunched at the end
    on unrelated topics. Returns (quiz tasks in study order, leftover
    minutes that exceed the 15-min per-quiz cap)."""
    if minutes <= 0 or not study_tasks:
        return [], minutes
    n = len(study_tasks)
    base, rem = divmod(minutes, n)
    quizzes, leftover = [], 0
    for i, st in enumerate(study_tasks):
        mins = base + (1 if i < rem else 0)
        if mins > 15:
            leftover += mins - 15
            mins = 15
        if mins <= 0:
            continue
        t = topics_by_id.get(str(st.get("topic_id")))
        if t is None:
            leftover += mins
            continue
        used.add(f"quiz:{t.get('id')}")
        q = _task(t, "quiz", mins, day, focus)
        q["reason"] = f"{t.get('title')}: quiz right after studying it"
        quizzes.append(q)
    return quizzes, leftover


def _sequence(
    study: list[dict[str, Any]], revision: list[dict[str, Any]], quiz: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    """Order the day as study → its quiz → revision break → next pair.

    Quiz tasks are matched to the study task with the same topic_id (the
    paired quiz built above); unmatched quizzes (leftover pool picks) go
    after the pairs, interleaved with remaining revisions. Minutes and
    split totals are untouched — this only reorders."""
    quiz_by_topic: dict[str, list[dict[str, Any]]] = {}
    for q in quiz:
        quiz_by_topic.setdefault(str(q.get("topic_id")), []).append(q)
    rev = list(revision)
    out: list[dict[str, Any]] = []
    for st in study:
        out.append(st)
        paired = quiz_by_topic.get(str(st.get("topic_id"))) or []
        if paired:
            out.append(paired.pop(0))
        if rev:
            out.append(rev.pop(0))
    extra_quiz = [q for qs in quiz_by_topic.values() for q in qs]
    # Leftover quiz/revision alternate so neither bunches at the end.
    while extra_quiz or rev:
        if extra_quiz:
            out.append(extra_quiz.pop(0))
        if rev:
            out.append(rev.pop(0))
    return out


def build_routine(state: dict[str, Any], today: date, days: int = 7) -> list[dict[str, Any]]:
    """Rebuild the next `days` routine from current scores. Pure function:
    same state + same date -> same routine (auditable, no AI)."""
    topics: list[dict[str, Any]] = list(state.get("topics") or [])
    focus: list[str] = list(state.get("focus_subjects") or [])[:2]
    from core.planner.calendar_bd import day_info, study_minutes_for_day

    daily_minutes = study_minutes_for_day(state, today)
    exam = state.get("exam_date")
    exam_date = date.fromisoformat(str(exam)) if exam else None

    # Missed-day spread: overdue revisions are distributed across the coming
    # days (max ~1/3 of the revision budget per day from backlog), instead of
    # all landing tomorrow. We simulate by virtual due dates.
    backlog = [
        t
        for t in topics
        if t.get("revision_due") and date.fromisoformat(str(t["revision_due"])) < today
    ]
    backlog.sort(key=lambda t: -priority(t, today, focus))
    spread_due: dict[str, date] = {}
    per_day_backlog = max(1, (len(backlog) + 2) // 3)
    for i, t in enumerate(backlog):
        spread_due[str(t.get("id"))] = today + timedelta(days=i // per_day_backlog)

    routine = []
    total_days = days
    if exam_date:
        total_days = max(1, min(days, (exam_date - today).days or 1))
    strong_given_week_slot: set[str] = set()
    scheduled_count: dict[str, int] = {}  # rotate: later days pick fresher topics
    for offset in range(days):
        day = today + timedelta(days=offset)
        if exam_date and day >= exam_date and offset > 0:
            break  # exam day itself is not a study day (days_remaining = exam - today)
        # BD calendar: Fri/Sat weekend + public holidays free the
        # school (6-10) / college (11-12) day, so study budget grows;
        # admission has no institution day and a larger flexible cap.
        daily_minutes = study_minutes_for_day(state, day)
        fortnight = bool(exam_date and 1 <= (exam_date - day).days <= 14)
        split = EXAM_FORTNIGHT_SPLIT if fortnight else DAILY_SPLIT
        budget = {k: int(round(daily_minutes * v)) for k, v in split.items()}
        budget["study"] += daily_minutes - sum(budget.values())

        def due_on(t: dict[str, Any], _day: date = day) -> bool:
            due = spread_due.get(str(t.get("id"))) or (
                date.fromisoformat(str(t["revision_due"])) if t.get("revision_due") else None
            )
            return bool(due and due <= _day)

        def _needs_study(t: dict[str, Any]) -> bool:
            status = topic_status(float(t.get("score") or 0), int(t.get("answered") or 0))
            if status == "strong":
                # A stale setup "shaky" mark must not drag a measured
                # strong topic back into the study pool.
                return False
            if t.get("last_studied"):
                # Studied topics move to the revision ladder (+1/+3/+7/+16);
                # they must not re-enter the study pool the next day just
                # because answered<5 still reads "not_enough_data". Only a
                # measured weak attempt at/after studying sends it back.
                last_attempt = str(t.get("last_attempt_date") or "")
                if not (last_attempt >= str(t["last_studied"]) and status == "weak"):
                    return False
            return status in ("weak", "not_enough_data", "improving") or t.get("mark") in (
                "not_started",
                "shaky",
            )

        weak_new = [t for t in topics if _needs_study(t)]
        revision = [t for t in topics if due_on(t)]
        if not revision:
            # Nothing due (new student): revision share must not collapse into
            # study (80/0/20). Early-revise weak/done topics instead.
            revision = [
                t
                for t in topics
                if topic_status(float(t.get("score") or 0), int(t.get("answered") or 0))
                != "strong"
                and (
                    t.get("mark") in ("done", "shaky")
                    or topic_status(float(t.get("score") or 0), int(t.get("answered") or 0))
                    in ("weak", "improving")
                )
            ] or [
                t
                for t in topics
                if topic_status(float(t.get("score") or 0), int(t.get("answered") or 0))
                != "strong"
            ]
        quiz_pool = [
            t
            for t in topics
            if int(t.get("answered") or 0) < MIN_QUESTIONS_FOR_SCORE
            or topic_status(float(t.get("score") or 0), int(t.get("answered") or 0)) != "strong"
        ]
        used: set[str] = set()

        # Demote topics already scheduled earlier this week so the 7 days
        # are not identical copies of day 1.
        def _rot(pool: Any) -> Any:
            def _key(item: Any, _c: Any = scheduled_count) -> Any:
                return _c.get(str(item.get("id")), 0)

            return sorted(pool, key=_key)

        weak_new, revision, quiz_pool = _rot(weak_new), _rot(revision), _rot(quiz_pool)
        study_tasks = _pick(
            weak_new, budget["study"], "study", day, focus, used, scheduled=scheduled_count
        )
        revision_tasks = _pick(
            revision,
            budget["revision"],
            "revision",
            day,
            focus,
            used,
            per_task=15,
            scheduled=scheduled_count,
        )
        # Quiz is paired to today's study topics (same chapter/part),
        # split across them; only minutes beyond the per-quiz cap fall
        # back to the general quiz pool.
        topics_by_id = {str(t.get("id")): t for t in topics}
        quiz_tasks, quiz_left = _paired_quiz(
            study_tasks, topics_by_id, budget["quiz"], day, focus, used
        )
        if quiz_left > 0:
            quiz_tasks += _pick(
                quiz_pool,
                quiz_left,
                "quiz",
                day,
                focus,
                used,
                per_task=15,
                scheduled=scheduled_count,
            )
        tasks = study_tasks + revision_tasks + quiz_tasks
        # Totals must equal the student's daily budget: unused revision/quiz
        # minutes (e.g. nothing due today) move to study/quiz, never vanish,
        # and no kind may push the day over budget.
        leftover = daily_minutes - sum(t["minutes"] for t in tasks)
        if leftover > 0 and topics:
            for kind, pool, per in (
                # Never refill leftover minutes from the full topic list:
                # that pulled studied/strong topics back into study.
                ("study", weak_new, 25),
                ("quiz", quiz_pool, 15),
                ("revision", revision, 15),
            ):
                if leftover <= 0:
                    break
                extra = _pick(
                    pool, leftover, kind, day, focus, used, per_task=per, scheduled=scheduled_count
                )
                tasks += extra
                leftover -= sum(t["minutes"] for t in extra)
            while leftover > 0 and tasks:
                # Few topics: repeat top topic as separate capped sessions,
                # never one giant 180-min block.
                block = min(25, leftover)
                tasks.append(
                    {
                        **tasks[0],
                        "minutes": block,
                        "reason": str(tasks[0].get("reason") or "") + " (continued session)",
                    }
                )
                leftover -= block
        # Balance: strong subjects keep a small weekly slot (once in 7 days).
        if offset == total_days - 1:
            for t in topics:
                subj = str(t.get("subject"))
                if (
                    topic_status(float(t.get("score") or 0), int(t.get("answered") or 0))
                    == "strong"
                    and subj not in strong_given_week_slot
                ):
                    strong_given_week_slot.add(subj)
                    # Weekly strong slot lives INSIDE the daily budget:
                    # take its minutes from the longest task, never add on top.
                    donor = max(tasks, key=lambda x: x["minutes"], default=None)
                    slot = 10 if donor and donor["minutes"] > 10 else 0
                    if donor and slot:
                        donor["minutes"] -= slot
                    tasks.append(
                        {
                            "topic_id": t.get("id"),
                            "subject": t.get("subject"),
                            "title": t.get("title"),
                            "kind": "revision",
                            "minutes": slot,
                            "priority": priority(t, day, focus),
                            "score": t.get("score"),
                            "status": "strong",
                            "reason": f"{t.get('title')}: strong — small weekly slot to stay sharp",
                        }
                    )
        tasks = [t for t in tasks if t["minutes"] > 0]
        # Final order: study → its quiz → revision, pair by pair. This is
        # the order home path / Plan / wizard preview all render.
        tasks = _sequence(
            [t for t in tasks if t["kind"] == "study"],
            [t for t in tasks if t["kind"] == "revision"],
            [t for t in tasks if t["kind"] == "quiz"],
        )
        for topic_id in {str(t["topic_id"]) for t in tasks}:
            scheduled_count[topic_id] = scheduled_count.get(topic_id, 0) + 1
        actual_split = {
            k: sum(t["minutes"] for t in tasks if t["kind"] == k)
            for k in ("study", "revision", "quiz")
        }
        info = day_info(day, state.get("class_level"), bool(state.get("admission_candidate")))
        routine.append(
            {
                "date": day.isoformat(),
                "exam_fortnight": fortnight,
                "planned_minutes": sum(t["minutes"] for t in tasks),
                "split_minutes": actual_split,
                "tasks": tasks,
                "is_weekend": info["is_weekend"],
                "is_holiday": info["is_holiday"],
                "holiday_name_en": info["holiday_name_en"],
                "holiday_name_bn": info["holiday_name_bn"],
                "institution": info["institution"],
                "institution_open": info["institution_open"],
                "day_status_en": info["day_status_en"],
                "day_status_bn": info["day_status_bn"],
            }
        )
    return routine


def apply_attempt(
    topic: dict[str, Any], questions: list[dict[str, Any]], kind: str, today: date
) -> dict[str, Any]:
    """Measure -> score. Mutates a copy; returns updated topic.
    kind: quiz | check (5-question setup check) | revision."""
    t = dict(topic)
    latest = attempt_score(questions)
    old = t.get("score")
    if old is None:
        old = SEED_SCORE.get(str(t.get("mark") or "shaky"), 45.0)
    t["score"] = update_topic_score(float(old), latest)
    t["answered"] = int(t.get("answered") or 0) + len(questions)
    t["correct"] = int(t.get("correct") or 0) + sum(1 for q in questions if q.get("correct"))
    t["last_attempt_score"] = latest
    t["last_attempt_kind"] = kind
    t["last_attempt_date"] = today.isoformat()
    due = t.get("revision_due")
    was_due = bool(due and date.fromisoformat(str(due)) <= today)
    if kind == "revision" or was_due:
        if latest >= 50:  # remembered: advance 1/3/7/16 ladder
            step = int(t.get("revision_step") or 0) + 1
        else:  # forgotten: restart ladder, revise tomorrow
            step = 0
        t["revision_step"] = step
        t["revision_due"] = next_revision_date(today, step).isoformat()
    t["status"] = topic_status(float(t["score"]), int(t["answered"]))
    if t["status"] == "strong":
        # Measured strong clears the setup guess (shaky/not_started),
        # otherwise the stale mark keeps resurfacing in pools/reasons.
        t["mark"] = "done"
    return t


def mark_studied(topic: dict[str, Any], today: date) -> dict[str, Any]:
    t = dict(topic)
    t["mark"] = "done"
    t["last_studied"] = today.isoformat()
    t["revision_step"] = 0
    t["revision_due"] = next_revision_date(today, 0).isoformat()  # +1 day
    return t
