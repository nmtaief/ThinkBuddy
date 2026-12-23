"""Nightly AI planner: marks snapshot -> formula decision -> AI wording.

Runs once a day at 00:00 (12am) Asia/Dhaka (asyncio loop started from the app
lifespan, no new dependencies). For every student with a study-loop setup
and at least one learning signal in the last 7 days it:

  1. snapshots the marks data (quiz, homework/broad AI scores, topic
     progress, planner tasks, chat questions incl. repetitive asks,
     learning signals) into state["nightly"] (+ compact history, cap 30),
  2. decides weak/focus subjects with fixed formula guardrails (auditable;
     the AI never decides), marks weak topics shaky (never unmarks "done"),
     bumps weak-topic importance (capped) and rebuilds the routine through
     the existing study_loop.build_routine,
  3. asks DeepSeek (active LLM gateway) ONLY for recommendation/reason
     wording, from compact aggregates (no raw chat beyond the top
     repetitive questions, truncated). AI failure / no key -> formula text.

Cost guardrails: env NIGHTLY_AI_ENABLED (default true),
NIGHTLY_AI_MAX_TOKENS (default 300, hard cap 400), idempotent per Dhaka
date (checked before any AI call), sequential students, inactive students
skipped, one pg advisory lock so replicas do not double-run.

Top level imports are stdlib + the pure study_loop module only, so the
formula helpers can be imported and unit-tested without a database.
All DB/model imports happen inside the async functions.
"""

from __future__ import annotations

import asyncio
import copy
import json
import logging
import os
import re
from collections import Counter
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, cast
from zoneinfo import ZoneInfo

from core.planner import study_loop as loop

logger = logging.getLogger(__name__)

DHAKA = ZoneInfo("Asia/Dhaka")
RUN_AT = time(0, 0)  # 00:00 (12am) Asia/Dhaka daily
WINDOW_DAYS = 7
HISTORY_CAP = 30
REPETITIVE_TOP = 5
REPETITIVE_TRUNC = 120
MAX_TOKENS_CAP = 400
MAX_TOKENS_DEFAULT = 300
# DeepSeek pricing used for the recorded estimate.
COST_IN_PER_1M_USD = 0.15
COST_OUT_PER_1M_USD = 0.60
BDT_PER_USD = 122.0
ADVISORY_LOCK_KEY = 2026122212  # arbitrary stable bigint for pg_try_advisory_lock
STATE_KEY = "study_loop_v1"

# Weakness formula thresholds (weakness 0-100, higher = weaker).
WEAK_SUBJECT_MIN = 55.0
FOCUS_SECOND_MIN = 45.0
FOCUS_FALLBACK_MIN = 40.0
EXISTING_FOCUS_BONUS = 3.0  # hysteresis: avoid daily focus flip-flop
REPETITIVE_BONUS_CAP = 8.0
SLOW_BONUS_CAP = 5.0
WEAK_TOPIC_IMPORTANCE_FLOOR = 1.5
WEAK_TOPIC_IMPORTANCE_CAP = 2.5

_STOPWORDS = {
    "the",
    "a",
    "an",
    "of",
    "in",
    "on",
    "is",
    "are",
    "was",
    "were",
    "what",
    "why",
    "how",
    "when",
    "where",
    "which",
    "who",
    "explain",
    "please",
    "tell",
    "me",
    "about",
    "this",
    "that",
    "with",
    "for",
    "and",
    "or",
    "to",
    "from",
    "chapter",
    "page",
    "book",
    "class",
    "ki",
    "keno",
    "kivabe",
    "kibhabe",
    "bujhiye",
    "bujhao",
    "dao",
    "den",
    "bolen",
    "bolo",
    "mane",
    "example",
    "udahoron",
    "short",
    "note",
    "details",
    "কী",
    "কেন",
    "কীভাবে",
    "বুঝিয়ে",
    "দাও",
    "মানে",
    "অধ্যায়",
    "পৃষ্ঠা",
}
_TOKEN_RE = re.compile(r"[0-9a-zA-Z\u0980-\u09FF]+")


# --------------------------------------------------------------------------
# Env / schedule helpers (pure)
# --------------------------------------------------------------------------


def nightly_enabled() -> bool:
    return os.getenv("NIGHTLY_AI_ENABLED", "true").strip().lower() not in {
        "0",
        "false",
        "no",
        "off",
        "",
    }


def nightly_max_tokens() -> int:
    try:
        value = int(os.getenv("NIGHTLY_AI_MAX_TOKENS", "") or MAX_TOKENS_DEFAULT)
    except ValueError:
        value = MAX_TOKENS_DEFAULT
    return max(50, min(MAX_TOKENS_CAP, value))


def dhaka_now(now: datetime | None = None) -> datetime:
    return (now or datetime.now(UTC)).astimezone(DHAKA)


def seconds_until_next_run(now: datetime | None = None) -> float:
    """Seconds until the next 00:00 Asia/Dhaka."""
    local = dhaka_now(now)
    target = datetime.combine(local.date(), RUN_AT, tzinfo=DHAKA)
    if local >= target:
        target += timedelta(days=1)
    return max(1.0, (target - local).total_seconds())


def estimate_cost(
    tokens_in: int, tokens_out: int, max_tokens: int | None = None
) -> dict[str, float]:
    """Recorded cost estimate; output tokens capped at the request cap."""
    capped_out = min(max(0, tokens_out), max_tokens or MAX_TOKENS_CAP)
    usd = (max(0, tokens_in) * COST_IN_PER_1M_USD + capped_out * COST_OUT_PER_1M_USD) / 1_000_000
    return {"cost_usd": round(usd, 6), "cost_bdt": round(usd * BDT_PER_USD, 4)}


# --------------------------------------------------------------------------
# Pure text / mark helpers
# --------------------------------------------------------------------------


def slugify(text: str) -> str:
    return "-".join(_TOKEN_RE.findall((text or "").lower()))


def tokens(text: str) -> set[str]:
    return {
        t
        for t in _TOKEN_RE.findall((text or "").lower())
        if t not in _STOPWORDS and (len(t) >= 3 or t.isdigit())
    }


def normalize_question(text: str) -> str:
    """Normalized form for repetitive-question grouping."""
    return " ".join(_TOKEN_RE.findall((text or "").lower()))


def normalize_mark(value: Any) -> float | None:
    """Normalize a stored mark to 0-100.

    Stored scales are not uniform: fractions (0-1), broad/homework rubric
    marks (0-10) and percents (0-100) all occur. A value in (1, 10] is far
    more likely a /10 rubric mark than a <10% percent, so it is scaled x10.
    """
    if value is None:
        return None
    try:
        x = float(value)
    except (TypeError, ValueError):
        return None
    if x <= 1.0:
        x *= 100.0
    elif x <= 10.0:
        x *= 10.0
    return round(max(0.0, min(100.0, x)), 1)


def repetitive_questions(questions: list[str]) -> list[dict[str, Any]]:
    """Questions asked >=2 times (normalized), top 5, text truncated."""
    groups: dict[str, dict[str, Any]] = {}
    for q in questions:
        key = normalize_question(q)
        if len(key) < 3:
            continue
        entry = groups.setdefault(
            key, {"question": (q or "").strip()[:REPETITIVE_TRUNC], "count": 0}
        )
        entry["count"] += 1
    repeated = [e for e in groups.values() if e["count"] >= 2]
    repeated.sort(key=lambda e: (-e["count"], e["question"]))
    return repeated[:REPETITIVE_TOP]


def _subject_registry(topics: list[dict[str, Any]]) -> dict[str, Any]:
    """Setup subjects in topic order + slug/name lookup to canonical name."""
    subjects: list[str] = []
    lookup: dict[str, str] = {}
    for t in topics:
        subject = str(t.get("subject") or "").strip()
        if not subject:
            continue
        if subject not in subjects:
            subjects.append(subject)
        for raw in (subject, t.get("subject_slug")):
            if raw:
                lookup[slugify(str(raw))] = subject
                lookup[str(raw).strip().lower()] = subject
    return {"subjects": subjects, "lookup": lookup}


def match_question(
    question: str, topics: list[dict[str, Any]], session_subject: str | None = None
) -> dict[str, Any]:
    """Match a chat question to a topic/subject by token overlap.

    The chat session's subject, when it is a setup subject, restricts the
    topic candidates (and is the subject fallback when no topic matches).
    Returns {"subject": canonical-or-None, "topic_id": id-or-None}.
    """
    registry = _subject_registry(topics)
    session_canonical = None
    if session_subject:
        session_canonical = registry["lookup"].get(slugify(str(session_subject))) or registry[
            "lookup"
        ].get(str(session_subject).strip().lower())
    q_tokens = tokens(question)
    candidates = [
        t for t in topics if not session_canonical or t.get("subject") == session_canonical
    ]
    best: tuple[float, dict[str, Any]] | None = None
    for t in candidates:
        title_tokens = tokens(str(t.get("title") or ""))
        if not title_tokens:
            continue
        overlap = len(q_tokens & title_tokens)
        if not overlap:
            continue
        # Prefer more overlapping tokens, then a tighter title match.
        score = overlap + overlap / len(title_tokens)
        if best is None or score > best[0]:
            best = (score, t)
    if best is not None:
        return {"subject": best[1].get("subject"), "topic_id": best[1].get("id")}
    return {"subject": session_canonical, "topic_id": None}


# --------------------------------------------------------------------------
# Signal aggregation (pure: plain dicts in, snapshot dict out)
# --------------------------------------------------------------------------


def _empty_subject_agg(subject: str, in_setup: bool) -> dict[str, Any]:
    return {
        "subject": subject,
        "in_setup": in_setup,
        "topic_count": 0,
        "topics_done": 0,
        "topics_shaky": 0,
        "topics_not_started": 0,
        "topic_answered": 0,
        "topic_correct": 0,
        "_topic_score_weighted": 0.0,
        "last_studied": None,
        "quiz_attempts": 0,
        "_quiz_attempt_ids": set(),
        "quiz_answered": 0,
        "quiz_correct": 0,
        "quiz_time_spent_s": 0.0,
        "homework_submissions": 0,
        "homework_scored": 0,
        "_hw_score_sum": 0.0,
        "tasks_total": 0,
        "tasks_done": 0,
        "tasks_skipped": 0,
        "homework_tasks_total": 0,
        "homework_tasks_done": 0,
        "chat_questions": 0,
        "repetitive_asks": 0,
        "repetitive_extra": 0,
        "learning_signals": 0,
        "learning_signal_sources": {},
    }


def _empty_topic_agg(topic: dict[str, Any]) -> dict[str, Any]:
    return {
        "topic_id": topic.get("id"),
        "subject": topic.get("subject"),
        "title": topic.get("title"),
        "mark": topic.get("mark"),
        "score": topic.get("score"),
        "answered": int(topic.get("answered") or 0),
        "correct": int(topic.get("correct") or 0),
        "last_studied": topic.get("last_studied"),
        "last_attempt_date": topic.get("last_attempt_date"),
        "quiz_answered": 0,
        "quiz_correct": 0,
        "quiz_time_spent_s": 0.0,
        "homework_scored": 0,
        "_hw_score_sum": 0.0,
        "chat_questions": 0,
        "repetitive_asks": 0,
        "learning_signals": 0,
    }


def aggregate_signals(
    state: dict[str, Any],
    *,
    quiz_attempts: list[dict[str, Any]] | None = None,
    quiz_items: list[dict[str, Any]] | None = None,
    broad_submissions: list[dict[str, Any]] | None = None,
    chat_questions: list[dict[str, Any]] | None = None,
    chat_total: int | None = None,
    learning_signals: list[dict[str, Any]] | None = None,
    tasks: list[dict[str, Any]] | None = None,
    chapter_subjects: dict[str, str] | None = None,
    window_start: date | None = None,
) -> dict[str, Any]:
    """Build the per-subject/per-topic marks snapshot from plain rows.

    Row shapes (DB layer converts ORM rows to these):
      quiz_attempts: {id, score}
      quiz_items/broad/learning/tasks: {chapter_id, concept_id, ...} with
        quiz_items {attempt_id, is_correct, time_spent_ms},
        broad {ai_score}, learning {source}, tasks {type, status,
        completed_recent, subject_hint}
      chat_questions: {content, session_subject}
      chapter_subjects: {chapter_id_str: subject slug or name}
    """
    topics = list(state.get("topics") or [])
    registry = _subject_registry(topics)
    lookup: dict[str, str] = registry["lookup"]
    chapter_subjects = chapter_subjects or {}

    subjects: dict[str, dict[str, Any]] = {
        s: _empty_subject_agg(s, True) for s in registry["subjects"]
    }
    topic_aggs: dict[str, dict[str, Any]] = {
        str(t.get("id")): _empty_topic_agg(t) for t in topics if t.get("id")
    }

    by_chapter: dict[str, list[dict[str, Any]]] = {}
    by_concept: dict[str, list[dict[str, Any]]] = {}
    for t in topics:
        if t.get("chapter_id"):
            by_chapter.setdefault(str(t["chapter_id"]), []).append(t)
        if t.get("concept_id"):
            by_concept.setdefault(str(t["concept_id"]), []).append(t)

    def resolve(
        chapter_id: Any, concept_id: Any, subject_hint: Any = None
    ) -> tuple[str | None, dict | None]:
        """(subject bucket name, topic-or-None) for a signal row."""
        matched: list[dict[str, Any]] = []
        if concept_id and str(concept_id) in by_concept:
            matched = by_concept[str(concept_id)]
        elif chapter_id and str(chapter_id) in by_chapter:
            matched = by_chapter[str(chapter_id)]
        if matched:
            topic = matched[0] if len(matched) == 1 else None
            return str(matched[0].get("subject")), topic
        raw = subject_hint or (chapter_subjects.get(str(chapter_id)) if chapter_id else None)
        if raw:
            canonical = lookup.get(slugify(str(raw))) or lookup.get(str(raw).strip().lower())
            return canonical or str(raw), None
        return None, None

    def subject_agg(name: str | None) -> dict[str, Any] | None:
        if not name:
            return None
        if name not in subjects:
            subjects[name] = _empty_subject_agg(name, name in registry["subjects"])
        return subjects[name]

    # Topic progress (marks already measured by the study loop).
    topic_recent = 0
    for t in topics:
        agg = subject_agg(str(t.get("subject") or "") or None)
        if agg is None:
            continue
        agg["topic_count"] += 1
        mark = str(t.get("mark") or "not_started")
        if mark in ("done", "shaky", "not_started"):
            agg[f"topics_{mark}"] += 1
        answered = int(t.get("answered") or 0)
        agg["topic_answered"] += answered
        agg["topic_correct"] += int(t.get("correct") or 0)
        if answered and t.get("score") is not None:
            agg["_topic_score_weighted"] += float(t["score"]) * answered
        for field in ("last_studied", "last_attempt_date"):
            value = t.get(field)
            if value and window_start and str(value) >= window_start.isoformat():
                topic_recent += 1
                break
        if t.get("last_studied") and (
            not agg["last_studied"] or str(t["last_studied"]) > str(agg["last_studied"])
        ):
            agg["last_studied"] = t["last_studied"]

    # Quiz attempts (overall) + items (per subject/topic).
    attempt_scores = [
        s for s in (normalize_mark(a.get("score")) for a in quiz_attempts or []) if s is not None
    ]
    for item in quiz_items or []:
        subject, topic = resolve(item.get("chapter_id"), item.get("concept_id"))
        agg = subject_agg(subject)
        tagg = topic_aggs.get(str(topic.get("id"))) if topic else None
        if item.get("is_correct") is None:
            continue
        seconds = float(item.get("time_spent_ms") or 0) / 1000.0
        for target in (agg, tagg):
            if target is None:
                continue
            target["quiz_answered"] += 1
            target["quiz_correct"] += 1 if item["is_correct"] else 0
            target["quiz_time_spent_s"] = round(target["quiz_time_spent_s"] + seconds, 1)
        if agg is not None and item.get("attempt_id"):
            agg["_quiz_attempt_ids"].add(str(item["attempt_id"]))

    # Homework / written broad submissions.
    hw_scores: list[float] = []
    for sub in broad_submissions or []:
        subject, topic = resolve(sub.get("chapter_id"), sub.get("concept_id"))
        agg = subject_agg(subject)
        tagg = topic_aggs.get(str(topic.get("id"))) if topic else None
        score = normalize_mark(sub.get("ai_score"))
        if agg is not None:
            agg["homework_submissions"] += 1
        if score is not None:
            hw_scores.append(score)
            for target in (agg, tagg):
                if target is not None:
                    target["homework_scored"] += 1
                    target["_hw_score_sum"] += score

    # Planner tasks (progress; only completed/skipped count as activity,
    # auto-created todo tasks are system-generated, not a student signal).
    task_activity = 0
    for task in tasks or []:
        subject, _topic = resolve(
            task.get("chapter_id"), task.get("concept_id"), task.get("subject_hint")
        )
        agg = subject_agg(subject)
        status = str(task.get("status") or "todo")
        is_homework = str(task.get("type") or "") in ("homework", "broad")
        if status in ("done", "skipped") or task.get("completed_recent"):
            task_activity += 1
        if agg is None:
            continue
        agg["tasks_total"] += 1
        if status == "done":
            agg["tasks_done"] += 1
        elif status == "skipped":
            agg["tasks_skipped"] += 1
        if is_homework:
            agg["homework_tasks_total"] += 1
            if status == "done":
                agg["homework_tasks_done"] += 1

    # Chat questions + repetitive asks, matched to topic/subject.
    chat_rows = chat_questions or []
    repetitive = repetitive_questions([str(r.get("content") or "") for r in chat_rows])
    for row in chat_rows:
        matched = match_question(str(row.get("content") or ""), topics, row.get("session_subject"))
        agg = subject_agg(matched["subject"])
        if agg is not None:
            agg["chat_questions"] += 1
        if matched["topic_id"] and str(matched["topic_id"]) in topic_aggs:
            topic_aggs[str(matched["topic_id"])]["chat_questions"] += 1
    for entry in repetitive:
        matched = match_question(entry["question"], topics)
        entry["subject"] = matched["subject"]
        entry["topic_id"] = matched["topic_id"]
        agg = subject_agg(matched["subject"])
        if agg is not None:
            agg["repetitive_asks"] += entry["count"]
            agg["repetitive_extra"] += entry["count"] - 1
        if matched["topic_id"] and str(matched["topic_id"]) in topic_aggs:
            topic_aggs[str(matched["topic_id"])]["repetitive_asks"] += entry["count"]

    # Learning signals.
    signal_sources: Counter[str] = Counter()
    for signal in learning_signals or []:
        source = str(signal.get("source") or "unknown")
        signal_sources[source] += 1
        subject, topic = resolve(signal.get("chapter_id"), signal.get("concept_id"))
        agg = subject_agg(subject)
        if agg is not None:
            agg["learning_signals"] += 1
            sources = agg["learning_signal_sources"]
            sources[source] = sources.get(source, 0) + 1
        if topic and str(topic.get("id")) in topic_aggs:
            topic_aggs[str(topic["id"])]["learning_signals"] += 1

    # Finalize averages; drop private accumulators.
    for agg in subjects.values():
        agg["quiz_attempts"] = len(agg.pop("_quiz_attempt_ids"))
        weighted = agg.pop("_topic_score_weighted")
        agg["topic_score"] = (
            round(weighted / agg["topic_answered"], 1) if agg["topic_answered"] else None
        )
        agg["quiz_score_avg"] = (
            round(100.0 * agg["quiz_correct"] / agg["quiz_answered"], 1)
            if agg["quiz_answered"]
            else None
        )
        agg["quiz_avg_seconds_per_question"] = (
            round(agg["quiz_time_spent_s"] / agg["quiz_answered"], 1)
            if agg["quiz_answered"]
            else None
        )
        hw_sum = agg.pop("_hw_score_sum")
        agg["homework_ai_score_avg"] = (
            round(hw_sum / agg["homework_scored"], 1) if agg["homework_scored"] else None
        )
        agg["task_completion_rate"] = (
            round(agg["tasks_done"] / agg["tasks_total"], 2) if agg["tasks_total"] else None
        )
    for tagg in topic_aggs.values():
        hw_sum = tagg.pop("_hw_score_sum")
        tagg["homework_ai_score_avg"] = (
            round(hw_sum / tagg["homework_scored"], 1) if tagg["homework_scored"] else None
        )
        tagg["quiz_score_avg"] = (
            round(100.0 * tagg["quiz_correct"] / tagg["quiz_answered"], 1)
            if tagg["quiz_answered"]
            else None
        )

    totals = {
        "quiz_attempts": len(quiz_attempts or []),
        "quiz_score_avg": (
            round(sum(attempt_scores) / len(attempt_scores), 1) if attempt_scores else None
        ),
        "quiz_answered": sum(a["quiz_answered"] for a in subjects.values()),
        "quiz_correct": sum(a["quiz_correct"] for a in subjects.values()),
        "quiz_time_spent_s": round(sum(a["quiz_time_spent_s"] for a in subjects.values()), 1),
        "homework_submissions": len(broad_submissions or []),
        "homework_scored": len(hw_scores),
        "homework_ai_score_avg": (round(sum(hw_scores) / len(hw_scores), 1) if hw_scores else None),
        "chat_questions_asked": chat_total if chat_total is not None else len(chat_rows),
        "repetitive_questions": len(repetitive),
        "learning_signals": sum(signal_sources.values()),
        "tasks_total": len(tasks or []),
        "tasks_done": sum(1 for t in tasks or [] if t.get("status") == "done"),
        "topics_recently_active": topic_recent,
    }
    has_recent = bool(
        totals["quiz_attempts"]
        or totals["homework_submissions"]
        or totals["chat_questions_asked"]
        or totals["learning_signals"]
        or task_activity
        or topic_recent
    )
    return {
        "window_days": WINDOW_DAYS,
        "subjects": subjects,
        "topics": topic_aggs,
        "chat": {"questions_asked": totals["chat_questions_asked"], "repetitive": repetitive},
        "learning_signals": {
            "total": totals["learning_signals"],
            "by_source": dict(signal_sources),
        },
        "totals": totals,
        "has_recent_signals": has_recent,
    }


# --------------------------------------------------------------------------
# Formula decision (pure; AI can never override this)
# --------------------------------------------------------------------------


def subject_weakness(agg: dict[str, Any]) -> dict[str, Any]:
    """Weakness 0-100 from marks, plus small capped repetitive/slow bonuses.

    Sufficient evidence: >=5 topic answers, or quiz (>=3 answered),
    homework (>=1 scored), or repetitive asks (extra repeats >=2).
    """
    components: dict[str, float] = {}
    weighted = weight_sum = 0.0
    for name, score, weight in (
        ("topic", agg.get("topic_score"), 0.45),
        ("quiz", agg.get("quiz_score_avg"), 0.30),
        ("homework", agg.get("homework_ai_score_avg"), 0.20),
    ):
        if score is not None:
            components[name] = round(100.0 - float(score), 1)
            weighted += components[name] * weight
            weight_sum += weight
    if weight_sum:
        base = weighted / weight_sum
    elif agg.get("repetitive_extra"):
        base = 50.0  # repeated asking alone: neutral base, bonus decides
    else:
        base = 0.0
    repetitive_bonus = min(REPETITIVE_BONUS_CAP, 2.0 * int(agg.get("repetitive_extra") or 0))
    avg_seconds = agg.get("quiz_avg_seconds_per_question")
    slow_bonus = 0.0
    if avg_seconds is not None:
        if avg_seconds > 120:
            slow_bonus = 3.0
        elif avg_seconds > 90:
            slow_bonus = 1.5
    slow_bonus = min(
        SLOW_BONUS_CAP,
        slow_bonus
        + min(2.0, float((agg.get("learning_signal_sources") or {}).get("quiz_slow", 0))),
    )
    weakness = round(max(0.0, min(100.0, base + repetitive_bonus + slow_bonus)), 1)
    sufficient = bool(
        int(agg.get("topic_answered") or 0) >= 5
        or int(agg.get("quiz_answered") or 0) >= 3
        or int(agg.get("homework_scored") or 0) >= 1
        or int(agg.get("repetitive_extra") or 0) >= 2
    )
    return {
        "weakness": weakness,
        "sufficient": sufficient,
        "components": components,
        "repetitive_bonus": repetitive_bonus,
        "slow_bonus": slow_bonus,
    }


def decide(state: dict[str, Any], signals: dict[str, Any]) -> dict[str, Any]:
    """Formula guardrails: weak/focus subjects (max 2) + weak topics."""
    topics = list(state.get("topics") or [])
    registry = _subject_registry(topics)
    setup_subjects = registry["subjects"]
    previous_focus = [s for s in (state.get("focus_subjects") or []) if s in setup_subjects][:2]

    weakness: dict[str, dict[str, Any]] = {}
    for subject in setup_subjects:
        agg = (signals.get("subjects") or {}).get(subject) or _empty_subject_agg(subject, True)
        weakness[subject] = subject_weakness(agg)

    def rank_key(subject: str) -> float:
        bonus = EXISTING_FOCUS_BONUS if subject in previous_focus else 0.0
        return cast(float, weakness[subject]["weakness"] + bonus)

    sufficient = [s for s in setup_subjects if weakness[s]["sufficient"]]
    ranked = sorted(sufficient, key=lambda s: -rank_key(s))
    weak_subjects = [s for s in ranked if weakness[s]["weakness"] >= WEAK_SUBJECT_MIN]

    if weak_subjects:
        focus = weak_subjects[:2]
        if len(focus) == 1:  # add next clearly-improving subject, if any
            for subject in ranked:
                if subject not in focus and weakness[subject]["weakness"] >= FOCUS_SECOND_MIN:
                    focus.append(subject)
                    break
    elif previous_focus:
        focus = list(previous_focus)  # no weak subject: keep existing, no churn
    elif ranked and weakness[ranked[0]]["weakness"] >= FOCUS_FALLBACK_MIN:
        focus = [ranked[0]]
    else:
        focus = []

    topic_aggs = signals.get("topics") or {}
    weak_topic_ids: list[str] = []
    for topic in topics:
        tagg = topic_aggs.get(str(topic.get("id"))) or {}
        score = topic.get("score")
        by_marks = score is not None and float(score) < 50 and int(topic.get("answered") or 0) >= 5
        by_repeats = int(tagg.get("repetitive_asks") or 0) >= 3
        if by_marks or by_repeats:
            weak_topic_ids.append(str(topic.get("id")))

    reasons: list[str] = []
    for subject in weak_subjects:
        agg = (signals.get("subjects") or {}).get(subject) or {}
        bits = []
        if agg.get("topic_score") is not None:
            bits.append(f"topic score {agg['topic_score']}")
        if agg.get("quiz_score_avg") is not None:
            bits.append(f"quiz {agg['quiz_score_avg']}%")
        if agg.get("homework_ai_score_avg") is not None:
            bits.append(f"homework {agg['homework_ai_score_avg']}")
        if agg.get("repetitive_extra"):
            bits.append(f"{agg['repetitive_extra']} repeated asks")
        reasons.append(f"{subject} is weak ({', '.join(bits) or 'low marks'})")
    if not sufficient:
        reasons.append("Not enough recent evidence to change focus subjects.")
    elif not weak_subjects:
        reasons.append("No subject is below the weak threshold; focus kept stable.")

    return {
        "weak_subjects": weak_subjects,
        "focus_subjects": focus,
        "previous_focus_subjects": previous_focus,
        "kept_existing_focus": focus == previous_focus,
        "sufficient_subjects": sufficient,
        "subject_weakness": weakness,
        "weak_topic_ids": weak_topic_ids,
        "reasons": reasons,
    }


def apply_decision(
    state: dict[str, Any], decision: dict[str, Any], snapshot: dict[str, Any]
) -> dict[str, Any]:
    """Apply formula decision + snapshot to a copy of the study-loop state.

    Weak topics become "shaky" unless already "done" (done is never
    unmarked automatically); weak-topic importance is raised to a capped
    floor (idempotent, no daily runaway). History keeps compact entries,
    one per date, capped at 30.
    """
    new_state = copy.deepcopy(state)
    new_state["focus_subjects"] = list(decision["focus_subjects"])[:2]
    weak_ids = set(decision["weak_topic_ids"])
    for topic in new_state.get("topics") or []:
        if str(topic.get("id")) in weak_ids:
            if topic.get("mark") != "done":
                topic["mark"] = "shaky"
            # Raise to a capped floor only: never lowers a setup importance
            # above the cap, never accumulates across nights.
            importance = float(topic.get("exam_importance") or 1.0)
            topic["exam_importance"] = round(
                max(importance, min(WEAK_TOPIC_IMPORTANCE_FLOOR, WEAK_TOPIC_IMPORTANCE_CAP)), 2
            )
    new_state["nightly"] = snapshot
    history = [
        h for h in (new_state.get("nightly_history") or []) if h.get("date") != snapshot.get("date")
    ]
    history.append(_history_entry(snapshot))
    history.sort(key=lambda h: str(h.get("date") or ""))
    new_state["nightly_history"] = history[-HISTORY_CAP:]
    return new_state


def _history_entry(snapshot: dict[str, Any]) -> dict[str, Any]:
    subjects = {}
    for name, agg in ((snapshot.get("signals") or {}).get("subjects") or {}).items():
        if agg.get("in_setup"):
            subjects[name] = {
                "topic_score": agg.get("topic_score"),
                "quiz_score_avg": agg.get("quiz_score_avg"),
                "homework_ai_score_avg": agg.get("homework_ai_score_avg"),
                "answered": agg.get("topic_answered"),
                "repetitive_asks": agg.get("repetitive_asks"),
            }
    decision = snapshot.get("decision") or {}
    ai = snapshot.get("ai") or {}
    return {
        "date": snapshot.get("date"),
        "focus_subjects": decision.get("focus_subjects") or [],
        "weak_subjects": decision.get("weak_subjects") or [],
        "subject_weakness": {
            s: w.get("weakness") for s, w in (decision.get("subject_weakness") or {}).items()
        },
        "subjects": subjects,
        "totals": (snapshot.get("signals") or {}).get("totals") or {},
        "recommendation": snapshot.get("recommendation"),
        "ai_used": bool(ai.get("used")),
        "cost_usd": ai.get("cost_usd", 0.0),
        "cost_bdt": ai.get("cost_bdt", 0.0),
    }


# --------------------------------------------------------------------------
# AI wording (formula decision is final; AI only phrases it)
# --------------------------------------------------------------------------


def formula_recommendation(decision: dict[str, Any]) -> tuple[str, str]:
    focus = decision.get("focus_subjects") or []
    weak = decision.get("weak_subjects") or []
    if weak:
        recommendation = (
            f"Tomorrow focus on {', '.join(focus[:2])}. "
            "Start with the weak topics, then revision and a short quiz."
        )
    elif focus:
        recommendation = (
            f"Keep focusing on {', '.join(focus[:2])} tomorrow: "
            "revise first, then a short quiz to check progress."
        )
    else:
        recommendation = (
            "Keep the current routine tomorrow: revise due topics and "
            "take a short quiz so we can measure progress."
        )
    reason = (
        " ".join(decision.get("reasons") or [])
        or "Based on the last 7 days of quiz, homework and chat signals."
    )
    return recommendation, reason


def build_ai_messages(
    state: dict[str, Any], signals: dict[str, Any], decision: dict[str, Any], run_date: date
) -> list[dict[str, str]]:
    """Compact aggregates only; no raw chat beyond top repetitive (truncated)."""
    subjects = []
    for subject in decision.get("sufficient_subjects") or []:
        agg = (signals.get("subjects") or {}).get(subject) or {}
        subjects.append(
            {
                "subject": subject,
                "weakness": (decision["subject_weakness"].get(subject) or {}).get("weakness"),
                "topic_score": agg.get("topic_score"),
                "answered": agg.get("topic_answered"),
                "quiz_avg": agg.get("quiz_score_avg"),
                "homework_avg": agg.get("homework_ai_score_avg"),
                "repetitive_asks": agg.get("repetitive_asks"),
            }
        )
    subjects.sort(key=lambda s: -(s["weakness"] or 0))
    payload = {
        "date": run_date.isoformat(),
        "class_level": state.get("class_level"),
        "exam_date": state.get("exam_date"),
        "formula_focus_subjects": decision.get("focus_subjects"),
        "formula_weak_subjects": decision.get("weak_subjects"),
        "subjects": subjects[:12],
        "repetitive_questions": [
            {"question": r["question"], "count": r["count"]}
            for r in (signals.get("chat") or {}).get("repetitive") or []
        ],
        "totals": signals.get("totals"),
    }
    system = (
        "You write a short nightly study recommendation for a Bangladeshi "
        "school student. The formula focus/weak subjects are FINAL; do not "
        'change them. Reply with ONLY JSON: {"recommendation": str, '
        '"focus_subjects": [..], "weak_subjects": [..], "reason": str}. '
        "recommendation <= 280 chars, reason <= 200 chars, simple English, "
        "encouraging, concrete next steps. Echo the formula subjects exactly."
    )
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": json.dumps(payload, ensure_ascii=False)},
    ]


def parse_ai_response(content: str, valid_subjects: list[str]) -> dict[str, Any] | None:
    """Parse + validate AI JSON; subjects must exist in the setup."""
    if not content:
        return None
    text = content.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*|\s*```$", "", text, flags=re.S).strip()
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        data = json.loads(text[start : end + 1])
    except (ValueError, TypeError):
        return None
    if not isinstance(data, dict):
        return None
    recommendation = str(data.get("recommendation") or "").strip()[:400]
    if not recommendation:
        return None
    valid = set(valid_subjects)
    return {
        "recommendation": recommendation,
        "reason": str(data.get("reason") or "").strip()[:300],
        "ai_focus_subjects": [s for s in data.get("focus_subjects") or [] if s in valid][:2],
        "ai_weak_subjects": [s for s in data.get("weak_subjects") or [] if s in valid][:5],
    }


# --------------------------------------------------------------------------
# DB layer (imports inside functions; sequential, per-student isolation)
# --------------------------------------------------------------------------

_student_locks: dict[str, asyncio.Lock] = {}


def _student_lock(student_id: Any) -> asyncio.Lock:
    return _student_locks.setdefault(str(student_id), asyncio.Lock())


async def _load_state(db: Any, student_id: Any) -> tuple[Any, dict | None]:
    from sqlalchemy import select

    from core.planner.models import StudentStudySettings

    row = (
        await db.execute(
            select(StudentStudySettings).where(StudentStudySettings.student_id == student_id)
        )
    ).scalar_one_or_none()
    if row is None:
        return None, None
    state = (row.ai_adjustments or {}).get(STATE_KEY)
    return row, copy.deepcopy(state) if state else None


async def _collect_rows(db: Any, student_id: Any, since: datetime) -> dict[str, Any]:
    """Fetch last-7-days rows as plain dicts; each source fails soft."""
    from sqlalchemy import func, select
    from sqlalchemy.orm import selectinload

    rows: dict[str, Any] = {
        "quiz_attempts": [],
        "quiz_items": [],
        "broad_submissions": [],
        "chat_questions": [],
        "chat_total": 0,
        "learning_signals": [],
        "tasks": [],
        "chapter_subjects": {},
    }
    chapter_ids: set[Any] = set()

    async def guard(name: str, coro: Any) -> None:
        try:
            await coro
        except Exception:
            logger.exception("Nightly signal source %s failed for %s", name, student_id)
            await db.rollback()

    async def quiz() -> None:
        from core.quiz.models import AttemptItem, Question, QuizAttempt

        attempts = (
            (
                await db.execute(
                    select(QuizAttempt)
                    .where(
                        QuizAttempt.student_id == student_id,
                        QuizAttempt.state == "submitted",
                        func.coalesce(QuizAttempt.submitted_at, QuizAttempt.created_at) >= since,
                    )
                    .limit(200)
                )
            )
            .scalars()
            .all()
        )
        rows["quiz_attempts"] = [{"id": str(a.id), "score": a.score} for a in attempts]
        if not attempts:
            return
        items = (
            await db.execute(
                select(AttemptItem, Question)
                .join(QuizAttempt, AttemptItem.attempt_id == QuizAttempt.id)
                .join(Question, AttemptItem.question_id == Question.id)
                .where(
                    QuizAttempt.student_id == student_id,
                    QuizAttempt.state == "submitted",
                    func.coalesce(QuizAttempt.submitted_at, QuizAttempt.created_at) >= since,
                )
                .limit(2000)
            )
        ).all()
        for item, question in items:
            if question.chapter_id:
                chapter_ids.add(question.chapter_id)
            rows["quiz_items"].append(
                {
                    "attempt_id": str(item.attempt_id),
                    "is_correct": item.is_correct,
                    "time_spent_ms": item.time_spent_ms,
                    "chapter_id": str(question.chapter_id) if question.chapter_id else None,
                    "concept_id": question.concept_id,
                }
            )

    async def broad() -> None:
        from core.quiz.models import AttemptItem, BroadSubmission, Question, QuizAttempt

        subs = (
            await db.execute(
                select(BroadSubmission, Question)
                .join(AttemptItem, BroadSubmission.attempt_item_id == AttemptItem.id)
                .join(QuizAttempt, AttemptItem.attempt_id == QuizAttempt.id)
                .join(Question, AttemptItem.question_id == Question.id)
                .where(QuizAttempt.student_id == student_id, BroadSubmission.created_at >= since)
                .limit(200)
            )
        ).all()
        for sub, question in subs:
            if question.chapter_id:
                chapter_ids.add(question.chapter_id)
            rows["broad_submissions"].append(
                {
                    "ai_score": sub.ai_score,
                    "chapter_id": str(question.chapter_id) if question.chapter_id else None,
                    "concept_id": question.concept_id,
                }
            )

    async def chat() -> None:
        from core.chat.models import ChatMessage, ChatSession

        rows["chat_total"] = (
            await db.execute(
                select(func.count(ChatMessage.id))
                .join(ChatSession, ChatMessage.session_id == ChatSession.id)
                .where(
                    ChatSession.student_id == student_id,
                    ChatMessage.role == "user",
                    ChatMessage.created_at >= since,
                )
            )
        ).scalar() or 0
        messages = (
            await db.execute(
                select(ChatMessage.content, ChatSession.subject)
                .join(ChatSession, ChatMessage.session_id == ChatSession.id)
                .where(
                    ChatSession.student_id == student_id,
                    ChatMessage.role == "user",
                    ChatMessage.created_at >= since,
                )
                .order_by(ChatMessage.created_at.desc())
                .limit(500)
            )
        ).all()
        rows["chat_questions"] = [
            {"content": content, "session_subject": subject} for content, subject in messages
        ]

    async def learning() -> None:
        from core.quiz.models import LearningSignal

        signals = (
            (
                await db.execute(
                    select(LearningSignal)
                    .where(LearningSignal.student_id == student_id, LearningSignal.at >= since)
                    .limit(1000)
                )
            )
            .scalars()
            .all()
        )
        for signal in signals:
            if signal.chapter_id:
                chapter_ids.add(signal.chapter_id)
            rows["learning_signals"].append(
                {
                    "source": signal.source,
                    "chapter_id": str(signal.chapter_id) if signal.chapter_id else None,
                    "concept_id": signal.concept_id,
                }
            )

    async def tasks() -> None:
        from sqlalchemy import or_

        from core.planner.models import Task

        task_rows = (
            (
                await db.execute(
                    select(Task)
                    .where(
                        Task.student_id == student_id,
                        or_(Task.created_at >= since, Task.completed_at >= since),
                    )
                    .limit(500)
                )
            )
            .scalars()
            .all()
        )
        for task in task_rows:
            if task.chapter_id:
                chapter_ids.add(task.chapter_id)
            refs = task.refs or {}
            rows["tasks"].append(
                {
                    "type": task.type,
                    "status": task.status,
                    "chapter_id": str(task.chapter_id) if task.chapter_id else None,
                    "concept_id": refs.get("concept_id"),
                    "subject_hint": refs.get("subject") or refs.get("subject_slug"),
                    "completed_recent": bool(task.completed_at and task.completed_at >= since),
                }
            )

    async def chapters() -> None:
        if not chapter_ids:
            return
        from core.curriculum.models import Chapter

        chapter_rows = (
            (
                await db.execute(
                    select(Chapter)
                    .where(Chapter.id.in_(chapter_ids))
                    .options(selectinload(Chapter.book))
                )
            )
            .scalars()
            .all()
        )
        for chapter in chapter_rows:
            book = getattr(chapter, "book", None)
            subject = getattr(book, "subject", None) if book else None
            if subject:
                rows["chapter_subjects"][str(chapter.id)] = subject

    for name, fn in (
        ("quiz", quiz),
        ("broad", broad),
        ("chat", chat),
        ("learning_signals", learning),
        ("tasks", tasks),
        ("chapters", chapters),
    ):
        await guard(name, fn())
    return rows


async def run_nightly_for_student(
    db: Any,
    student_id: Any,
    *,
    force: bool = False,
    source: str = "manual",
    now: datetime | None = None,
) -> dict[str, Any]:
    """One student's nightly run. Idempotent per Dhaka date unless forced.

    Returns {status: done|already_done|skipped_no_setup|skipped_no_signals,
    date, nightly, focus_subjects, weak_subjects, recommendation, ai_used}.
    """
    async with _student_lock(student_id):
        return await _run_nightly_locked(db, student_id, force=force, source=source, now=now)


async def _run_nightly_locked(
    db: Any, student_id: Any, *, force: bool, source: str, now: datetime | None
) -> dict[str, Any]:
    local = dhaka_now(now)
    run_date = local.date()
    _row, state = await _load_state(db, student_id)
    if not state:
        return {"status": "skipped_no_setup", "date": run_date.isoformat(), "nightly": None}
    existing = state.get("nightly") or {}
    if not force and existing.get("date") == run_date.isoformat():
        # Idempotency check BEFORE collecting signals or calling AI.
        return {
            "status": "already_done",
            "date": run_date.isoformat(),
            "nightly": existing,
            "focus_subjects": state.get("focus_subjects") or [],
            "weak_subjects": (existing.get("decision") or {}).get("weak_subjects") or [],
            "recommendation": existing.get("recommendation"),
            "ai_used": bool((existing.get("ai") or {}).get("used")),
        }

    since = datetime.now(UTC) - timedelta(days=WINDOW_DAYS)
    rows = await _collect_rows(db, student_id, since)
    signals = aggregate_signals(state, window_start=run_date - timedelta(days=WINDOW_DAYS), **rows)
    if not signals["has_recent_signals"]:
        await db.rollback()  # release read transaction; nothing to save
        return {
            "status": "skipped_no_signals",
            "date": run_date.isoformat(),
            "nightly": existing or None,
            "focus_subjects": state.get("focus_subjects") or [],
        }

    decision = decide(state, signals)
    recommendation, reason = formula_recommendation(decision)
    max_tokens = nightly_max_tokens()
    ai_info: dict[str, Any] = {
        "used": False,
        "model": None,
        "tokens_in": 0,
        "tokens_out": 0,
        "max_tokens": max_tokens,
        "cost_usd": 0.0,
        "cost_bdt": 0.0,
        "ai_focus_subjects": [],
        "ai_weak_subjects": [],
    }

    gateway = None
    from core.chat.cost_limit import check_cost_limit

    _cost_ok = (await check_cost_limit(db, student_id))["allowed"]
    if nightly_enabled() and _cost_ok:
        try:
            from core.chat.llm import get_active_llm_gateway

            gateway = await get_active_llm_gateway(db)
        except Exception:
            logger.exception("Nightly LLM gateway lookup failed for %s", student_id)
    await db.rollback()  # do not hold a DB transaction across the AI call

    if gateway is not None:
        try:
            result = await gateway.generate_chat(
                build_ai_messages(state, signals, decision, run_date),
                timeout=35.0,
                max_tokens=max_tokens,
            )
            valid_subjects = _subject_registry(state.get("topics") or [])["subjects"]
            parsed = None
            if result is not None and getattr(result, "model", None) != "upstream-error":
                parsed = parse_ai_response(result.content or "", valid_subjects)
            if parsed is not None:
                # Formula decision overrides AI subjects; AI = wording only.
                recommendation = parsed["recommendation"]
                reason = parsed["reason"] or reason
                ai_info.update(
                    {
                        "used": True,
                        "model": result.model,
                        "tokens_in": int(result.tokens_in or 0),
                        "tokens_out": int(result.tokens_out or 0),
                        "ai_focus_subjects": parsed["ai_focus_subjects"],
                        "ai_weak_subjects": parsed["ai_weak_subjects"],
                        **estimate_cost(
                            int(result.tokens_in or 0), int(result.tokens_out or 0), max_tokens
                        ),
                    }
                )
            else:
                logger.warning("Nightly AI wording unusable for %s; formula text used", student_id)
        except Exception:
            logger.exception("Nightly AI call failed for %s; formula text used", student_id)

    snapshot: dict[str, Any] = {
        "date": run_date.isoformat(),
        "generated_at": local.isoformat(),
        "source": source,
        "window_days": WINDOW_DAYS,
        "signals": signals,
        "decision": decision,
        "focus_subjects": decision["focus_subjects"],
        "weak_subjects": decision["weak_subjects"],
        "recommendation": recommendation,
        "reason": reason,
        "ai": ai_info,
    }

    # Re-load fresh state (student may have studied during the AI call) and
    # re-check idempotency in case another replica finished first.
    row, fresh_state = await _load_state(db, student_id)
    if row is None or not fresh_state:
        await db.rollback()
        return {"status": "skipped_no_setup", "date": run_date.isoformat(), "nightly": None}
    fresh_existing = fresh_state.get("nightly") or {}
    if not force and fresh_existing.get("date") == run_date.isoformat():
        await db.rollback()
        return {
            "status": "already_done",
            "date": run_date.isoformat(),
            "nightly": fresh_existing,
            "focus_subjects": fresh_state.get("focus_subjects") or [],
            "weak_subjects": (fresh_existing.get("decision") or {}).get("weak_subjects") or [],
            "recommendation": fresh_existing.get("recommendation"),
            "ai_used": bool((fresh_existing.get("ai") or {}).get("used")),
        }

    new_state = apply_decision(fresh_state, decision, snapshot)
    # Adjust routine via the existing builder (payload also rebuilds it);
    # store a compact preview so the nightly record shows the effect.
    try:
        routine = loop.build_routine(new_state, run_date, days=7)
        snapshot["routine_preview"] = [
            {
                "date": day["date"],
                "planned_minutes": day["planned_minutes"],
                "split_minutes": day["split_minutes"],
                "tasks": [
                    {
                        "subject": t.get("subject"),
                        "title": t.get("title"),
                        "kind": t.get("kind"),
                        "minutes": t.get("minutes"),
                    }
                    for t in day["tasks"][:6]
                ],
            }
            for day in routine[:2]
        ]
    except Exception:
        logger.exception("Nightly routine rebuild failed for %s", student_id)
        snapshot["routine_preview"] = []

    adjustments = dict(row.ai_adjustments or {})
    adjustments[STATE_KEY] = new_state
    row.ai_adjustments = adjustments  # reassign so JSONB change is tracked
    await db.commit()
    if ai_info.get("used"):
        try:
            from core.chat.service import ChatService

            await ChatService(db).record_usage(
                student_id,
                count_message=False,
                tokens_in=int(ai_info.get("tokens_in") or 0),
                tokens_out=int(ai_info.get("tokens_out") or 0),
                paid=True,
            )
        except Exception:
            logger.exception("Nightly cost ledger record failed")
    logger.info(
        "Nightly done student=%s date=%s focus=%s weak=%s ai=%s cost_bdt=%s",
        student_id,
        run_date,
        decision["focus_subjects"],
        decision["weak_subjects"],
        ai_info["used"],
        ai_info["cost_bdt"],
    )
    return {
        "status": "done",
        "date": run_date.isoformat(),
        "nightly": snapshot,
        "focus_subjects": decision["focus_subjects"],
        "weak_subjects": decision["weak_subjects"],
        "recommendation": recommendation,
        "ai_used": ai_info["used"],
    }


async def run_nightly_all(now: datetime | None = None) -> dict[str, Any]:
    """Sequential run over all study-loop students, replica-safe."""
    from sqlalchemy import select, text

    from core.common.database import async_session_factory, engine
    from core.planner.models import StudentStudySettings

    summary: dict[str, Any] = {
        "date": dhaka_now(now).date().isoformat(),
        "students": 0,
        "done": 0,
        "already_done": 0,
        "skipped_no_signals": 0,
        "skipped_no_setup": 0,
        "errors": 0,
        "ai_used": 0,
        "cost_usd": 0.0,
        "cost_bdt": 0.0,
    }
    if not nightly_enabled():
        summary["status"] = "disabled"
        return summary

    # Hold a session-level advisory lock on a dedicated connection for the
    # whole run; other replicas see it and skip. Non-Postgres (tests) falls
    # back to per-date idempotency.
    lock_conn = None
    try:
        lock_conn = await engine.connect()
        acquired = (
            await lock_conn.execute(
                text("SELECT pg_try_advisory_lock(:key)"), {"key": ADVISORY_LOCK_KEY}
            )
        ).scalar()
        if not acquired:
            await lock_conn.close()
            summary["status"] = "locked_by_other_replica"
            logger.info("Nightly skipped: another replica holds the lock")
            return summary
    except Exception:
        logger.warning(
            "Nightly advisory lock unavailable; relying on per-date idempotency", exc_info=True
        )
        if lock_conn is not None:
            try:
                await lock_conn.rollback()
                await lock_conn.close()
            except Exception as _exc:
                logging.getLogger(__name__).debug("suppressed: %s", _exc)
            lock_conn = None

    try:
        async with async_session_factory() as db:
            try:
                student_ids = (
                    (
                        await db.execute(
                            select(StudentStudySettings.student_id).where(
                                StudentStudySettings.ai_adjustments.has_key(STATE_KEY)
                            )
                        )
                    )
                    .scalars()
                    .all()
                )
            except Exception:
                await db.rollback()
                rows = (
                    await db.execute(
                        select(StudentStudySettings.student_id, StudentStudySettings.ai_adjustments)
                    )
                ).all()
                student_ids = [sid for sid, adj in rows if (adj or {}).get(STATE_KEY)]
        summary["students"] = len(student_ids)
        for student_id in student_ids:  # sequential: bounded AI cost/rate
            try:
                async with async_session_factory() as db:
                    result = await run_nightly_for_student(db, student_id, source="cron", now=now)
                status = result.get("status") or "errors"
                if status in summary:
                    summary[status] += 1
                if result.get("ai_used"):
                    summary["ai_used"] += 1
                ai = (result.get("nightly") or {}).get("ai") or {}
                if status == "done":
                    summary["cost_usd"] = round(
                        summary["cost_usd"] + float(ai.get("cost_usd") or 0), 6
                    )
                    summary["cost_bdt"] = round(
                        summary["cost_bdt"] + float(ai.get("cost_bdt") or 0), 4
                    )
            except Exception:
                summary["errors"] += 1
                logger.exception("Nightly failed for student %s", student_id)
        summary["status"] = "done"
        logger.info("Nightly run complete: %s", summary)
        return summary
    finally:
        if lock_conn is not None:
            try:
                from sqlalchemy import text as _text

                await lock_conn.execute(
                    _text("SELECT pg_advisory_unlock(:key)"), {"key": ADVISORY_LOCK_KEY}
                )
                await lock_conn.commit()
            except Exception:
                logger.warning("Nightly advisory unlock failed", exc_info=True)
            finally:
                await lock_conn.close()


async def nightly_scheduler_loop() -> None:
    """Sleep until 00:00 Asia/Dhaka, run, repeat. Cancelled on shutdown.

    First iteration only: if the backend (re)starts in the 00:00-06:00
    window (e.g. it was down at midnight), run a catch-up after 60s;
    per-student date idempotency makes this cost-free for done students.
    """
    first = True
    while True:
        wait = seconds_until_next_run()
        if first and dhaka_now().hour < 6:
            wait = min(wait, 60.0)  # midnight catch-up after restart
        first = False
        logger.info("Nightly AI planner next run in %.0fs (00:00 Asia/Dhaka)", wait)
        await asyncio.sleep(wait)
        for attempt in range(3):
            try:
                await run_nightly_all()
                break
            except asyncio.CancelledError:
                raise
            except Exception:
                logger.exception("Nightly run attempt %d failed", attempt + 1)
                if attempt == 2 or dhaka_now().hour >= 6:
                    break
                await asyncio.sleep(600 * (attempt + 1))
        await asyncio.sleep(65)  # never re-trigger inside the same minute


def start_nightly_scheduler() -> asyncio.Task[None] | None:
    """Start the scheduler task from the app lifespan (running loop)."""
    if not nightly_enabled():
        logger.info("Nightly AI planner disabled (NIGHTLY_AI_ENABLED)")
        return None
    return asyncio.create_task(nightly_scheduler_loop(), name="nightly-ai-planner")
