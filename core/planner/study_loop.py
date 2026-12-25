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
Daily split: ~50% weak/new, ~30% revision, ~20% quiz; with a measured
weak topic, 10% becomes homework CQ on that weak chapter (45/25/20/10),
placed last in the day. Progress is quality: a weak attempt lowers the
score (signed score_delta), it never counts as strength.
Revision ladder after studying a topic: +7, +16, +30, +45 days.
Missed day: overdue work is spread over the next days (capped share/day),
never piled onto tomorrow. Last 14 days before exam: revision + mock focus.
Strong subjects still get a small weekly slot.
Every task carries a human reason line, e.g.
  "Trigonometry: 2 of 5 correct, revise today".
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any, cast

REVISION_LADDER_DAYS = (7, 16, 30, 45)
REVISION_MIN_STUDY_DAYS = 7
MIN_QUESTIONS_FOR_SCORE = 5
FOCUS_BOOST = 25.0
OVERDUE_BOOST_PER_DAY = 8.0
OVERDUE_BOOST_CAP = 40.0
DAILY_SPLIT = {"study": 0.50, "revision": 0.30, "quiz": 0.20}
EXAM_FORTNIGHT_SPLIT = {"study": 0.15, "revision": 0.50, "quiz": 0.35}
# Measured weakness earns extra homework inside the same daily budget
# (never added on top): study/revision/quiz/homework.
WEAK_HOMEWORK_SPLIT = {"study": 0.45, "revision": 0.25, "quiz": 0.20, "homework": 0.10}
WEAK_HOMEWORK_EXAM_SPLIT = {"study": 0.10, "revision": 0.45, "quiz": 0.35, "homework": 0.10}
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
    """step 0..3 -> +7/+16/+30/+45 days; beyond ladder -> +45 again."""
    idx = min(max(step, 0), len(REVISION_LADDER_DAYS) - 1)
    return studied_on + timedelta(days=REVISION_LADDER_DAYS[idx])


def already_studied(topic: dict[str, Any]) -> bool:
    return bool(topic.get("last_studied")) or topic.get("mark") == "done"


def revision_full_eligible(topic: dict[str, Any], day: date) -> bool:
    """Full revision only 7+ days after studying (user 2026-12-25)."""
    last = topic.get("last_studied")
    if last:
        return (day - date.fromisoformat(str(last))).days >= REVISION_MIN_STUDY_DAYS
    due = topic.get("revision_due")
    return bool(due and date.fromisoformat(str(due)) <= day and already_studied(topic))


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
    if kind == "homework":
        bits.append("extra homework CQ for this weak chapter")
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
        "load": t.get("load"),
    }


def _subject_key(t: dict[str, Any]) -> str:
    return str(t.get("subject_slug") or t.get("subject") or "")


def _current_per_subject(
    topics: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    """One current chapter per subject, in syllabus order.

    Topics arrive in catalog (chapter) order. A subject's current
    chapter is its earliest unfinished one; later chapters of the same
    subject never enter the routine until the current one is studied /
    measured strong, so Physics ch.1, Motion and Force can no longer
    run in parallel in the same week (user bug 2026-12-25)."""
    seen: set[str] = set()
    out: list[dict[str, Any]] = []
    for t in topics:
        key = _subject_key(t)
        if key in seen:
            continue
        seen.add(key)
        out.append(t)
    return out


def _pick(
    topics: list[dict[str, Any]],
    minutes: int,
    kind: str,
    today: date,
    focus: list[str],
    used: set[str],
    per_task: int = 25,
    scheduled: dict[str, int] | None = None,
    subject_days: dict[str, int] | None = None,
    avoid_subjects: set[str] | None = None,
    exclude_ids: set[str] | None = None,
    day_order: list[str] | None = None,
) -> list[dict[str, Any]]:
    """Pick tasks with real subject rotation.

    Hard rules (user bug 2026-12-25: every day was only Math+Physics
    and most selected subjects never appeared in the week):
    - at most ONE chapter per subject in a single pick (day);
    - subjects already scheduled on earlier days this week are demoted
      hard (70 pts/day) so unscheduled selected subjects come first;
    - subjects already studied today are demoted for revision picks,
      so the day mixes more subjects instead of repeating two.
    Focus/weak priority still decides day 1 and ties."""
    tasks: list[dict[str, Any]] = []
    left = minutes
    days_seen = subject_days or {}
    avoid = avoid_subjects or set()
    excluded = exclude_ids or set()
    # Saved hard/easy mixture: today's subject order for the SELECTED
    # subjects. Earlier in the order = scheduled earlier today.
    order_rank = {k: len(day_order or []) - i for i, k in enumerate(day_order or [])}

    def rank(t: dict[str, Any]) -> float:
        return (
            priority(t, today, focus)
            - 40.0 * days_seen.get(_subject_key(t), 0)
            - (25.0 if _subject_key(t) in avoid else 0.0)
            + 28.0 * order_rank.get(_subject_key(t), 0)
        )

    ranked = sorted(
        [t for t in topics if str(t.get("id")) not in excluded],
        key=lambda t: -rank(t),
    )
    picked: list[dict[str, Any]] = []
    picked_subjects: set[str] = set()
    # Balanced blocks: 60 study minutes over 3 subjects is 20+20+20,
    # never 25+25+10 (the third subject starved). Slots are planned
    # up front from the budget, then split evenly.
    eligible_subjects = {
        _subject_key(t)
        for t in ranked
        if f"{kind}:{t.get('id')}" not in used and _subject_key(t) not in picked_subjects
    }
    planned_slots = max(1, min(len(eligible_subjects), -(-minutes // per_task)))
    hard_picked = 0
    # Re-rank greedily so a third hard subject in one pick yields to an
    # easy/medium selected subject (hard/easy mixture within the day).
    pool = list(ranked)
    while pool and left > 0 and len(picked) < planned_slots:
        pool.sort(
            key=lambda t: (
                -(
                    rank(t)
                    - (55.0 if hard_picked >= 2 and t.get("load") == "hard" else 0.0)
                    + (18.0 if hard_picked >= 1 and t.get("load") == "easy" else 0.0)
                )
            )
        )
        t = pool.pop(0)
        key = f"{kind}:{t.get('id')}"
        subj = _subject_key(t)
        if key in used or subj in picked_subjects:
            continue
        used.add(key)
        picked_subjects.add(subj)
        picked.append(t)
        if t.get("load") == "hard":
            hard_picked += 1
        slots_left = max(1, planned_slots - len(picked) + 1)
        mins = min(left, max(10, round(left / slots_left)))
        # Cap a single block: one revision subject must not swallow
        # the whole 36-min revision budget as one sitting.
        mins = min(mins, per_task + 5)
        if len(picked) == planned_slots and left - mins <= 5:
            mins = left
        left -= mins
        tasks.append(_task(t, kind, mins, today, focus))
    # Budget left but every subject is capped (few subjects/topics):
    # continue the SAME current chapters in extra capped sessions,
    # round-robin — never pull in the next chapter of a subject.
    idx = 0
    while left > 0 and picked:
        if left <= 5 and tasks:
            # No 1-minute sessions: fold the tail into the last block.
            tasks[-1]["minutes"] += left
            break
        t = picked[idx % len(picked)]
        idx += 1
        mins = min(per_task, left)
        left -= mins
        task = _task(t, kind, mins, today, focus)
        task["reason"] = str(task.get("reason") or "") + " (continued session)"
        tasks.append(task)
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
    study: list[dict[str, Any]],
    revision: list[dict[str, Any]],
    quiz: list[dict[str, Any]],
    day_order: list[str] | None = None,
    homework: list[dict[str, Any]] | None = None,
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
    if day_order:
        # Follow the saved mixture order (hard -> easy -> hard ...),
        # not raw priority order (which put Math+Physics back to back).
        idx = {k: i for i, k in enumerate(day_order)}
        study = sorted(study, key=lambda t: idx.get(_subject_key(t), len(idx)))
    # Final hard/easy guard: if today's picks still place two hard
    # studies back to back (the easy subject went to revision),
    # swap a later easy/medium study between them.
    arranged: list[dict[str, Any]] = []
    pool = list(study)
    while pool:
        nxt = pool[0]
        if arranged and _subject_key(nxt) == _subject_key(arranged[-1]):
            swap = next(
                (t for t in pool if _subject_key(t) != _subject_key(arranged[-1])),
                None,
            )
            if swap is not None:
                nxt = swap
        if arranged and arranged[-1].get("load") == "hard" and nxt.get("load") == "hard":
            swap = next(
                (
                    t
                    for t in pool
                    if t.get("load") != "hard" and _subject_key(t) != _subject_key(arranged[-1])
                ),
                None,
            )
            if swap is not None:
                nxt = swap
        pool.remove(nxt)
        arranged.append(nxt)
    study = arranged
    out: list[dict[str, Any]] = []
    for st in study:
        out.append(st)
        paired = quiz_by_topic.get(str(st.get("topic_id"))) or []
        if paired:
            out.append(paired.pop(0))
        if rev:
            # Revision breather: after a hard study pick an easy/medium
            # revision, after an easy study a harder revision is fine.
            def _rev_rank(r: dict[str, Any], _st: dict[str, Any] = st) -> int:
                if _st.get("load") == "hard":
                    return {"easy": 0, "medium": 1, "hard": 2}.get(str(r.get("load")), 1)
                return {"hard": 0, "medium": 1, "easy": 2}.get(str(r.get("load")), 1)

            rev.sort(key=_rev_rank)
            out.append(rev.pop(0))
    extra_quiz = [q for qs in quiz_by_topic.values() for q in qs]
    # Leftover quiz/revision alternate so neither bunches at the end.
    while extra_quiz or rev:
        if extra_quiz:
            out.append(extra_quiz.pop(0))
        if rev:
            out.append(rev.pop(0))
    # Homework CQ is the day's last sitting: write after studying,
    # quizzing and revising the weak chapter, never before it.
    out.extend(homework or [])
    return out


def build_routine(state: dict[str, Any], today: date, days: int = 7) -> list[dict[str, Any]]:
    """Rebuild the next `days` routine from current scores. Pure function:
    same state + same date -> same routine (auditable, no AI)."""
    topics: list[dict[str, Any]] = list(state.get("topics") or [])
    # ONLY the subjects the student selected: if a saved selection
    # exists, topics outside it never enter routine/revision/quiz.
    selected = {str(x) for x in state.get("selected_subject_slugs") or []}
    if selected:
        topics = [t for t in topics if _subject_key(t) in selected] or topics
    focus: list[str] = list(state.get("focus_subjects") or [])[:2]
    # Saved hard/easy mixture (best of 2,000 candidates; regenerated
    # here only if the saved one is stale for this selection).
    from core.planner.routine_mixtures import mixture_for_state

    mixture = mixture_for_state({**state, "topics": topics}, today, days=days)
    if mixture:
        loads = mixture.get("subject_load") or {}
        topics = [{**t, "load": loads.get(_subject_key(t))} for t in topics]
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
    # Days each subject has already appeared this week: rotation input
    # so every selected subject reaches the weekly routine.
    subject_days: dict[str, int] = {}
    for offset in range(days):
        day = today + timedelta(days=offset)
        if exam_date and day >= exam_date and offset > 0:
            break  # exam day itself is not a study day (days_remaining = exam - today)
        # BD calendar: Fri/Sat weekend + public holidays free the
        # school (6-10) / college (11-12) day, so study budget grows;
        # admission has no institution day and a larger flexible cap.
        daily_minutes = study_minutes_for_day(state, day)
        fortnight = bool(exam_date and 1 <= (exam_date - day).days <= 14)
        has_weak = any(
            topic_status(float(t.get("score") or 0), int(t.get("answered") or 0)) == "weak"
            for t in topics
        )
        split = (
            WEAK_HOMEWORK_EXAM_SPLIT
            if fortnight and has_weak
            else WEAK_HOMEWORK_SPLIT
            if has_weak
            else EXAM_FORTNIGHT_SPLIT
            if fortnight
            else DAILY_SPLIT
        )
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
                # Studied topics move to the revision ladder (+7/+16/+30/+45);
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

        # One current chapter per subject (syllabus order): later
        # chapters wait until the current one is done.
        weak_new = _current_per_subject([t for t in topics if _needs_study(t)])
        # Revision gate (user 2026-12-25): full revision only after
        # 7 days of study; already-studied chapters get LIGHT revision
        # before that; new/shaky unstudied chapters get none (their
        # minutes go to study/homework instead).
        revision_full = _current_per_subject(
            sorted(
                [t for t in topics if due_on(t) and revision_full_eligible(t, day)],
                key=lambda t: str(
                    spread_due.get(str(t.get("id"))) or t.get("revision_due") or "9999-12-31"
                ),
            )
        )
        revision = revision_full or _current_per_subject(
            [
                t
                for t in topics
                if already_studied(t)
                and topic_status(float(t.get("score") or 0), int(t.get("answered") or 0))
                != "strong"
            ]
        )
        if not revision_full:
            # Light revision only: cap at ~10% of the day, give the
            # rest to study (weak/new work), never a full revision block
            # for material studied less than a week ago.
            light_cap = min(budget["revision"], max(10, round(daily_minutes * 0.10)))
            budget["study"] += budget["revision"] - light_cap
            budget["revision"] = light_cap if revision else 0
            if not revision:
                budget["study"] += light_cap
        quiz_pool = _current_per_subject(
            [
                t
                for t in topics
                if int(t.get("answered") or 0) < MIN_QUESTIONS_FOR_SCORE
                or topic_status(float(t.get("score") or 0), int(t.get("answered") or 0)) != "strong"
            ]
        )
        used: set[str] = set()
        day_order = (
            list(mixture["days"][offset])
            if mixture and offset < len(mixture.get("days") or [])
            else None
        )

        study_tasks = _pick(
            weak_new,
            budget["study"],
            "study",
            day,
            focus,
            used,
            subject_days=subject_days,
            day_order=day_order,
        )
        # Revision mixes OTHER subjects in: never the chapter just
        # studied today, and subjects not studied today come first.
        revision_tasks = _pick(
            revision,
            budget["revision"],
            "revision",
            day,
            focus,
            used,
            per_task=15,
            subject_days=subject_days,
            avoid_subjects={_subject_key(t) for t in study_tasks},
            exclude_ids={str(t.get("topic_id")) for t in study_tasks},
            day_order=list(reversed(day_order)) if day_order else None,
        )
        if not revision_tasks and budget["revision"] > 0:
            # Few selected subjects: light-revise already-studied
            # chapters only, never new material.
            revision_tasks = _pick(
                [t for t in weak_new if already_studied(t)],
                budget["revision"],
                "revision",
                day,
                focus,
                used,
                per_task=15,
                subject_days=subject_days,
                day_order=list(reversed(day_order)) if day_order else None,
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
                subject_days=subject_days,
                exclude_ids={str(t.get("topic_id")) for t in study_tasks},
                day_order=day_order,
            )
        # Extra homework only for measured weak chapters (one current
        # chapter per subject, weakest first), inside the budget.
        homework_pool = _current_per_subject(
            sorted(
                [
                    t
                    for t in topics
                    if topic_status(float(t.get("score") or 0), int(t.get("answered") or 0))
                    == "weak"
                ],
                key=lambda t: float(t.get("score") or 0),
            )
        )
        homework_tasks = (
            _pick(
                homework_pool,
                budget.get("homework", 0),
                "homework",
                day,
                focus,
                used,
                per_task=20,
                subject_days=subject_days,
                day_order=day_order,
            )
            if budget.get("homework", 0) > 0
            else []
        )
        tasks = study_tasks + revision_tasks + quiz_tasks + homework_tasks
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
                    pool,
                    leftover,
                    kind,
                    day,
                    focus,
                    used,
                    per_task=per,
                    subject_days=subject_days,
                    exclude_ids=(
                        {str(t.get("topic_id")) for t in study_tasks}
                        if kind == "revision"
                        else None
                    ),
                    day_order=day_order,
                )
                tasks += extra
                leftover -= sum(t["minutes"] for t in extra)
            _cont = [t for t in tasks if t["kind"] == "study"] or tasks
            _ci = 0
            while leftover > 0 and _cont:
                if leftover <= 5 and tasks:
                    tasks[-1]["minutes"] += leftover
                    break
                # Few topics: continued capped sessions of today's own
                # chapters, round-robin, never one giant block and
                # never the next chapter of a subject.
                block = min(25, leftover)
                base_task = _cont[_ci % len(_cont)]
                _ci += 1
                tasks.append(
                    {
                        **base_task,
                        "minutes": block,
                        "reason": str(base_task.get("reason") or "") + " (continued session)",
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
                            "subject_slug": t.get("subject_slug"),
                            "load": t.get("load"),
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
            day_order=day_order,
            homework=[t for t in tasks if t["kind"] == "homework"],
        )
        for subj_key in {_subject_key(t) for t in tasks if _subject_key(t)}:
            subject_days[subj_key] = subject_days.get(subj_key, 0) + 1
        actual_split = {
            k: sum(t["minutes"] for t in tasks if t["kind"] == k)
            for k in ("study", "revision", "quiz", "homework")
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
                "mixture_id": mixture.get("id") if mixture else None,
                "load_mix": {
                    load: sum(1 for t in tasks if t.get("load") == load)
                    for load in ("hard", "medium", "easy")
                },
                "subjects": sorted({str(t.get("subject")) for t in tasks if t.get("subject")}),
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
    t["previous_score"] = round(float(old), 1)
    t["score"] = update_topic_score(float(old), latest)
    # Signed quality change: weak work pulls progress DOWN (negative),
    # strong work pushes it up. Quantity alone never raises it.
    t["score_delta"] = round(float(t["score"]) - float(old), 1)
    t["answered"] = int(t.get("answered") or 0) + len(questions)
    t["correct"] = int(t.get("correct") or 0) + sum(1 for q in questions if q.get("correct"))
    t["last_attempt_score"] = latest
    t["last_attempt_kind"] = kind
    t["last_attempt_date"] = today.isoformat()
    due = t.get("revision_due")
    was_due = bool(due and date.fromisoformat(str(due)) <= today)
    if kind == "revision" or was_due:
        if latest >= 50:  # remembered: advance 7/16/30/45 ladder
            step = int(t.get("revision_step") or 0) + 1
        else:  # forgotten: restart ladder, revise in 7 days
            step = 0
        t["revision_step"] = step
        t["revision_due"] = next_revision_date(today, step).isoformat()
    # Additional weak update: any weak result (not only revision-kind)
    # schedules homework tomorrow + revision in 7 days, restarts the
    # ladder. A strong result clears the homework debt.
    if latest < 50:
        t["revision_step"] = 0
        # Homework tomorrow, revision only after 7 days.
        t["revision_due"] = (today + timedelta(days=REVISION_MIN_STUDY_DAYS)).isoformat()
        t["homework_due"] = (today + timedelta(days=1)).isoformat()
        t["homework_reason"] = "weak attempt: extra homework CQ"
        t["mark"] = "shaky"
    elif latest >= 75:
        t.pop("homework_due", None)
        t.pop("homework_reason", None)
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
    t["revision_due"] = next_revision_date(today, 0).isoformat()  # +7 days
    return t
