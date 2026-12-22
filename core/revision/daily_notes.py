"""Daily notes: deterministic base (0 tokens) + capped DeepSeek personal layer.

The note embeds real study-note excerpts (core.revision.study_notes,
extractive textbook notes) matched to today's/weak topics (max 3) and
recent quiz mistakes (ai_adjustments["quiz_mistakes_v1"], max 5 listed,
each with a linked note excerpt) -- still deterministic, still 0 tokens.

No model is called. A note is templated from data the student already has:
study-loop state (StudentStudySettings.ai_adjustments["study_loop_v1"],
same store as core.planner.study_loop_router), ProgressDaily rows, and
today's deterministic revision cards. Same state + same date -> same note.

History: today's note is snapshotted into
ai_adjustments["daily_notes_v1"][YYYY-MM-DD] (no migration, capped at 60
entries) when a settings row exists, so /daily-notes/history returns real
past notes. The shared demo account never writes: it gets a labelled
sample note built from class-9 cards instead.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import uuid
from datetime import date, datetime, timedelta
from typing import Annotated, Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth.dependencies import get_current_user
from core.auth.models import User
from core.common.database import get_db_session
from core.planner.models import StudentStudySettings
from core.progress.models import ProgressDaily
from core.revision.access import resolve_student_id
from core.revision.revision_cards import daily_cards

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Daily Notes"])
STATE_KEY = "daily_notes_v1"
ENABLED_KEY = "daily_notes_enabled"
STUDY_LOOP_KEY = "study_loop_v1"
MAX_SNAPSHOTS = 60
MISTAKES_KEY = "quiz_mistakes_v1"
MAX_MISTAKES_LISTED = 5
MAX_STUDY_NOTE_EXCERPTS = 3
STYLE_KEY = "daily_note_style"
PERSONAL_KEY = "daily_note_personal_v1"
PERSONAL_STYLES = ("short", "bullet", "example", "simple_bn")
PERSONAL_DAILY_LIMIT = 3
PERSONAL_INPUT_CHAR_BUDGET = 3600  # ~<=1500 tokens incl. system prompt
# Same DeepSeek estimate rates as core.planner.nightly / study_notes.
COST_IN_PER_1M_USD = 0.15
COST_OUT_PER_1M_USD = 0.60
BDT_PER_USD = 122.0


def personal_max_tokens() -> int:
    try:
        value = int(os.getenv("DAILY_NOTE_PERSONAL_MAX_TOKENS", "600"))
    except ValueError:
        value = 600
    return max(100, min(600, value))


def estimate_personal_cost(tokens_in: int, tokens_out: int) -> dict[str, float]:
    usd = (max(0, tokens_in) * COST_IN_PER_1M_USD
           + max(0, tokens_out) * COST_OUT_PER_1M_USD) / 1_000_000
    return {"cost_usd": round(usd, 6), "cost_bdt": round(usd * BDT_PER_USD, 4)}


def _strong_topics(state, limit=3):
    topics = [t for t in ((state or {}).get("topics") or [])
              if float(t.get("score") or 0) >= 75
              and int(t.get("answered") or 0) >= 5]
    topics.sort(key=lambda t: -float(t.get("score") or 0))
    return topics[:limit]


def _repeated_questions(state, limit=5):
    nightly = (state or {}).get("nightly") or {}
    signals = nightly.get("signals") or {} if isinstance(nightly, dict) else {}
    chat = signals.get("chat") or {}
    repeated = chat.get("repetitive") or []
    out = []
    for entry in repeated[:limit]:
        if isinstance(entry, dict) and entry.get("question"):
            out.append({"question": str(entry["question"])[:160],
                        "count": int(entry.get("count") or 0)})
    return out


def personal_signals(*, state, mistakes, tasks, weak, locale):
    """Compact own-student signals for the personal layer (no profile)."""
    def topic(t):
        return {"title": t.get("title"),
                "subject": t.get("subject_slug") or t.get("subject"),
                "score": t.get("score"), "answered": t.get("answered")}
    return {
        "locale": locale,
        "weak_topics": [topic(t) for t in weak],
        "strong_topics": [topic(t) for t in _strong_topics(state)],
        "today_tasks": [{"title": t.get("title"), "subject": t.get("subject"),
                         "kind": t.get("kind"), "reason": t.get("reason")}
                        for t in tasks[:6]],
        "recent_mistakes": [
            {"subject": m.get("subject"), "chapter": m.get("chapter"),
             "stem": str(m.get("stem") or "")[:160], "date": m.get("date")}
            for m in list(reversed(mistakes or []))[:5]],
        "repeated_questions": _repeated_questions(state),
    }


def personal_data_hash(signals, style, today):
    raw = json.dumps({"signals": signals, "style": style,
                      "date": today.isoformat()},
                     sort_keys=True, ensure_ascii=False, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


_STYLE_INSTRUCTIONS = {
    "short": "Very short: at most 8 lines total.",
    "bullet": "Bullet points only, grouped under the headings.",
    "example": "Example-heavy: one concrete worked example or practice "
               "question with answer for each weak topic (max 2).",
    "simple_bn": "Simple Bangla (Bangla script), easy words, short sentences.",
}


def personal_messages(signals, base_excerpt, style, locale):
    language = ("Bangla (Bangla script)" if style == "simple_bn"
                or locale != "en" else "English")
    system = (
        "You write ONE personal layer on top of a school student's daily "
        f"note, in {language}. Use ONLY the student signals and note "
        "excerpt given: never invent marks, dates, or textbook facts "
        "beyond the excerpt. Output markdown with exactly these headings: "
        "## Weakness focus / ## Extra practice / ## Skip for now. "
        "Weakness focus: name the weak topics with their scores and the "
        "one thing to fix first. Extra practice: extra example/practice "
        "for weak topics and recent mistakes only. Skip for now: strong "
        "topics to compress or skip today (say none if there are none). "
        f"Style: {_STYLE_INSTRUCTIONS.get(style, _STYLE_INSTRUCTIONS['bullet'])} "
        "Be concise; this is a revision layer, not an essay.")
    payload = {"student_signals": signals,
               "base_note_excerpt": base_excerpt}
    user = json.dumps(payload, ensure_ascii=False, default=str)
    # Hard input budget: trim the excerpt, never the signals.
    if len(user) > PERSONAL_INPUT_CHAR_BUDGET:
        overflow = len(user) - PERSONAL_INPUT_CHAR_BUDGET
        payload["base_note_excerpt"] = base_excerpt[:max(
            0, len(base_excerpt) - overflow - 1)]
        user = json.dumps(payload, ensure_ascii=False, default=str)
    return [{"role": "system", "content": system},
            {"role": "user", "content": user}]


def demo_personal_sample(locale, style):
    """Labelled deterministic sample for the demo account (no AI spend)."""
    if locale == "en":
        md = ("## Weakness focus\n- Sample: Algebra 38/100 — fix sign "
              "rules first.\n## Extra practice\n- Sample practice: "
              "simplify 3x - (2x - 5). Answer: x + 5.\n"
              "## Skip for now\n- Sample: strong topics are compressed "
              "so weak topics get the time.\n")
    else:
        md = ("## দুর্বলতায় মনোযোগ\n- নমুনা: বীজগণিত ৩৮/১০০ — আগে চিহ্নের "
              "নিয়ম ঠিক করো।\n## বাড়তি অনুশীলন\n- নমুনা: 3x - (2x - 5) "
              "সরল করো। উত্তর: x + 5।\n## আজ বাদ\n- নমুনা: শক্তিশালী "
              "বিষয় ছোট করে দুর্বল বিষয়ে সময় দাও।\n")
    return {"markdown": md, "style": style, "styles": list(PERSONAL_STYLES),
            "generated_by": "demo_sample", "cached": True,
            "tokens_in": 0, "tokens_out": 0, "cost_usd": 0.0,
            "cost_bdt": 0.0, "is_demo_sample": True,
            "fallback_reason": "demo_sample_only",
            "quota": {"limit": PERSONAL_DAILY_LIMIT, "used_today": 0,
                      "remaining": PERSONAL_DAILY_LIMIT}}


async def _resolve_gateway(db):
    """Active LLM gateway (admin DB config first, then env); test seam."""
    try:
        from core.chat.llm import get_active_llm_gateway

        return await get_active_llm_gateway(db)
    except Exception:
        logger.exception("daily note personal: gateway lookup failed")
        return None



def _today() -> date:
    return datetime.now(ZoneInfo("Asia/Dhaka")).date()


async def _settings(db: AsyncSession,
                    student_id: uuid.UUID) -> StudentStudySettings | None:
    return (await db.execute(
        select(StudentStudySettings).where(
            StudentStudySettings.student_id == student_id)
    )).scalar_one_or_none()


async def _progress(db: AsyncSession, student_id: uuid.UUID,
                    since: date) -> list[ProgressDaily]:
    rows = (await db.execute(
        select(ProgressDaily)
        .where(ProgressDaily.student_id == student_id,
               ProgressDaily.date >= since)
        .order_by(ProgressDaily.date.desc())
    )).scalars().all()
    return list(rows)


def _weak_topics(state: dict[str, Any] | None, limit: int = 3) -> list[dict[str, Any]]:
    topics = list((state or {}).get("topics") or [])
    topics.sort(key=lambda t: (float(t.get("score") or 0),
                               -int(t.get("answered") or 0)))
    return topics[:limit]


def _due_topics(state: dict[str, Any] | None, today: date) -> list[dict[str, Any]]:
    due = []
    for topic in (state or {}).get("topics") or []:
        raw = topic.get("revision_due")
        if not raw:
            continue
        try:
            if date.fromisoformat(str(raw)) <= today:
                due.append(topic)
        except ValueError:
            continue
    return due


def _routine_tasks(state: dict[str, Any] | None, today: date) -> list[dict[str, Any]]:
    if not state or not state.get("topics"):
        return []
    try:
        from core.planner.study_loop import build_routine

        routine = build_routine(state, today, days=1)
        return list(routine[0].get("tasks") or []) if routine else []
    except Exception:
        logger.exception("daily notes: study-loop routine unavailable")
        return []


def _study_note_sections(tasks: list[dict[str, Any]],
                         weak: list[dict[str, Any]],
                         mistakes: list[dict[str, Any]],
                         class_level: int | None,
                         is_demo_sample: bool,
                         ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Matched study-note excerpts for today + mistakes with linked notes."""
    try:
        from core.revision.study_notes import (matched_note_excerpts,
                                               sample_note_excerpts)
    except Exception:
        logger.exception("daily notes: study notes unavailable")
        return [], []
    topics = [{"title": t.get("title"), "subject": t.get("subject")}
              for t in tasks] + [
              {"title": t.get("title"),
               "subject": t.get("subject_slug") or t.get("subject")}
              for t in weak]
    try:
        excerpts = matched_note_excerpts(
            topics, class_level, MAX_STUDY_NOTE_EXCERPTS)
        if not excerpts and is_demo_sample:
            excerpts = sample_note_excerpts(class_level or 9,
                                            MAX_STUDY_NOTE_EXCERPTS)
        listed = []
        for mistake in list(reversed(mistakes))[:MAX_MISTAKES_LISTED]:
            linked = matched_note_excerpts(
                [{"title": mistake.get("chapter"),
                  "subject": mistake.get("subject")}],
                class_level, 1, max_chars=300)
            listed.append({**mistake,
                           "note_id": linked[0]["note_id"] if linked else None,
                           "note_title": linked[0]["title"] if linked else None,
                           "note_excerpt": linked[0]["excerpt"] if linked else ""})
        return excerpts, listed
    except Exception:
        logger.exception("daily notes: study-note matching failed")
        return [], []


def build_note(*, student_id: uuid.UUID, display_name: str,
               class_level: int | None, locale: str, today: date,
               state: dict[str, Any] | None,
               progress: list[ProgressDaily],
               is_demo_sample: bool = False,
               mistakes: list[dict[str, Any]] | None = None,
               ) -> dict[str, Any]:
    """Pure templating: student state in, markdown note out. No AI."""
    en = locale == "en"
    cards = daily_cards(student_id, class_level or (9 if is_demo_sample else None),
                        None, 3, today)
    weak = _weak_topics(state)
    due = _due_topics(state, today)
    tasks = _routine_tasks(state, today)
    exam_date = (state or {}).get("exam_date")
    days_to_exam = None
    if exam_date:
        try:
            days_to_exam = (date.fromisoformat(str(exam_date)) - today).days
        except ValueError:
            days_to_exam = None
    recent = progress[0] if progress else None

    lines: list[str] = []
    title = (f"# Daily note — {today.isoformat()}" if en
             else f"# আজকের নোট — {today.isoformat()}")
    lines.append(title)
    if is_demo_sample:
        lines.append("")
        lines.append("> Demo sample note. Sign in with your own account "
                     "for a note built from your study data." if en else
                     "> এটি ডেমো নমুনা নোট। নিজের অ্যাকাউন্টে সাইন ইন করলে "
                     "তোমার পড়ার তথ্য থেকে নোট তৈরি হবে।")
    if display_name:
        lines += ["", (f"Hello, {display_name}." if en
                       else f"হ্যালো, {display_name}।")]
    if days_to_exam is not None and days_to_exam >= 0:
        lines.append(f"Exam in {days_to_exam} day(s) ({exam_date})." if en
                     else f"পরীক্ষার বাকি {days_to_exam} দিন ({exam_date})।")

    lines += ["", "## " + ("Today's plan" if en else "আজকের পরিকল্পনা")]
    if tasks:
        for task in tasks[:6]:
            lines.append(f"- **{task.get('title')}** ({task.get('subject')}, "
                         f"{task.get('kind')}, {task.get('minutes')} min) — "
                         f"{task.get('reason')}")
    elif weak:
        for topic in weak:
            lines.append(f"- **{topic.get('title')}** ({topic.get('subject')}) — "
                         + (f"score {float(topic.get('score') or 0):.0f}/100"
                            if en else
                            f"স্কোর {float(topic.get('score') or 0):.0f}/১০০"))
    else:
        lines.append("- " + ("Set up your syllabus in Syllabus & Routine "
                             "to get a personal plan here." if en else
                             "Syllabus & Routine-এ তোমার সিলেবাস সেট আপ "
                             "করলেই এখানে ব্যক্তিগত পরিকল্পনা আসবে।"))

    if due:
        lines += ["", "## " + ("Revision due" if en else "রিভিশন বাকি")]
        for topic in due[:5]:
            lines.append(f"- {topic.get('title')} ({topic.get('subject')}) — "
                         f"{topic.get('revision_due')}")

    lines += ["", "## " + ("Revision cards" if en else "রিভিশন কার্ড")]
    if cards:
        for card in cards:
            lines.append(f"### {card.get('topic')} · {card.get('chapter')}")
            for point in card.get("back_points") or []:
                lines.append(f"- {point}")
    else:
        lines.append("- " + ("No cards for this class yet." if en
                             else "এই শ্রেণির জন্য এখনো কার্ড নেই।"))

    study_excerpts, listed_mistakes = _study_note_sections(
        tasks, weak, mistakes or [], class_level, is_demo_sample)
    if study_excerpts:
        lines += ["", "## " + ("Study notes for today" if en
                               else "আজকের পড়ার নোট")]
        for item in study_excerpts:
            pages = item.get("source_pages") or []
            page_text = (f" (pp. {pages[0]}–{pages[-1]})" if len(pages) > 1
                         else f" (p. {pages[0]})" if pages else "")
            lines.append(f"### {item.get('title')}{page_text}")
            if item.get("excerpt"):
                lines.append(item["excerpt"])
            lines.append(f"`note_id: {item.get('note_id')}`")
    if listed_mistakes:
        lines += ["", "## " + ("Recent quiz mistakes" if en
                               else "সাম্প্রতিক কুইজের ভুল")]
        for mistake in listed_mistakes:
            stem = str(mistake.get("stem") or "").strip()
            label = stem[:160] if stem else (
                f"{mistake.get('subject')} · {mistake.get('chapter')}")
            lines.append(f"- {label} ({mistake.get('date')})")
            if mistake.get("note_excerpt"):
                lines.append(f"  - {mistake['note_title']}: "
                             f"{mistake['note_excerpt']} "
                             f"`note_id: {mistake.get('note_id')}`")

    lines += ["", "## " + ("Progress" if en else "অগ্রগতি")]
    if recent is not None:
        quiz = (f", quiz average {recent.quiz_avg:.0f}%"
                if recent.quiz_avg is not None else "")
        lines.append(
            f"- {recent.date.isoformat()}: {recent.minutes} min, "
            f"{recent.tasks_done}/{recent.tasks_total} tasks, "
            f"streak {recent.streak}{quiz}." if en else
            f"- {recent.date.isoformat()}: {recent.minutes} মিনিট, "
            f"{recent.tasks_done}/{recent.tasks_total} কাজ, "
            f"স্ট্রিক {recent.streak}{quiz}।")
    else:
        lines.append("- " + ("No study activity recorded yet. "
                             "Finish one session today to start your streak."
                             if en else
                             "এখনো পড়ার রেকর্ড নেই। আজ একটি সেশন শেষ "
                             "করলেই স্ট্রিক শুরু হবে।"))

    return {
        "date": today.isoformat(),
        "student_id": str(student_id),
        "class_level": class_level,
        "is_demo_sample": is_demo_sample,
        "generated_by": "deterministic",
        "ai_tokens": 0,
        "cost_usd": 0.0,
        "enabled": True,
        "markdown": "\n".join(lines) + "\n",
        "sections": {
            "tasks": tasks[:6],
            "weak_topics": [{"title": t.get("title"), "subject": t.get("subject"),
                             "score": t.get("score")} for t in weak],
            "revision_due": [{"title": t.get("title"),
                              "subject": t.get("subject"),
                              "revision_due": t.get("revision_due")} for t in due[:5]],
            "card_ids": [c.get("id") for c in cards],
            "study_notes": study_excerpts,
            "quiz_mistakes": listed_mistakes,
            "strong_topics": [{"title": t.get("title"),
                               "subject": t.get("subject"),
                               "score": t.get("score")}
                              for t in _strong_topics(state)],
            "repeated_questions": _repeated_questions(state),
            "days_to_exam": days_to_exam,
        },
    }


async def _personal_layer(db, *, current_user, target_id, row, state,
                          mistakes, note, today, style):
    """Capped DeepSeek personal layer; deterministic fallback, own data.

    Cache: ai_adjustments[PERSONAL_KEY] keyed by student+date+style+
    data-hash (stored on the student's own settings row). Regeneration
    only happens when the hash changes (new quiz/mistake/style data),
    max PERSONAL_DAILY_LIMIT paid generations per day. Demo and
    parent-view never spend; they get the sample / cached layer only.
    """
    locale = current_user.locale or "bn"
    if bool(getattr(current_user, "is_demo", False)) \
            and target_id == current_user.id:
        return demo_personal_sample(locale, style)
    signals = personal_signals(
        state=state, mistakes=mistakes,
        tasks=note["sections"].get("tasks") or [],
        weak=[{"title": t["title"], "subject": t["subject"],
               "score": t["score"]} for t in
              note["sections"].get("weak_topics") or []],
        locale=locale)
    data_hash = personal_data_hash(signals, style, today)
    adjustments = dict(row.ai_adjustments or {}) if row is not None else {}
    personal = dict(adjustments.get(PERSONAL_KEY) or {})
    cache = dict(personal.get("cache") or {})
    used = (int(personal.get("count") or 0)
            if personal.get("date") == today.isoformat() else 0)
    quota = {"limit": PERSONAL_DAILY_LIMIT, "used_today": used,
             "remaining": max(0, PERSONAL_DAILY_LIMIT - used)}

    def fallback(reason):
        return {"markdown": "", "style": style,
                "styles": list(PERSONAL_STYLES),
                "generated_by": "deterministic_fallback", "cached": False,
                "tokens_in": 0, "tokens_out": 0, "cost_usd": 0.0,
                "cost_bdt": 0.0, "is_demo_sample": False,
                "fallback_reason": reason, "quota": quota}

    hit = cache.get(data_hash)
    if isinstance(hit, dict) and hit.get("markdown"):
        return {**hit, "style": style, "styles": list(PERSONAL_STYLES),
                "generated_by": "deepseek", "cached": True,
                "tokens_in": 0, "tokens_out": 0, "cost_usd": 0.0,
                "cost_bdt": 0.0, "is_demo_sample": False,
                "fallback_reason": None, "quota": quota}
    if target_id != current_user.id:
        return fallback("cached_only_for_viewer")
    if used >= PERSONAL_DAILY_LIMIT:
        return fallback("daily_limit_reached")
    gateway = await _resolve_gateway(db)
    if gateway is None:
        return fallback("no_llm_configured")
    model = (getattr(gateway, "primary_model", None)
             or os.getenv("DEEPSEEK_MODEL", "deepseek-chat"))
    if not (str(model).lower().startswith("deepseek")
            or "deepseek.com" in str(getattr(gateway, "api_base", ""))):
        return fallback("provider_not_deepseek")
    await db.rollback()  # do not hold a DB transaction across the AI call
    try:
        result = await gateway.generate_chat(
            personal_messages(signals, note["markdown"][:2400], style,
                              locale),
            timeout=35.0, max_tokens=personal_max_tokens())
    except Exception:
        logger.exception("daily note personal: DeepSeek call failed")
        return fallback("llm_call_failed")
    content = (getattr(result, "content", "") or "").strip()
    result_model = getattr(result, "model", None) or model
    if not content or result_model == "upstream-error" or len(content) < 40:
        return fallback("llm_output_unusable")
    tokens_in = int(getattr(result, "tokens_in", 0) or 0)
    tokens_out = int(getattr(result, "tokens_out", 0) or 0)
    cost = estimate_personal_cost(tokens_in, tokens_out)
    entry = {"markdown": content, "model": result_model,
             "date": today.isoformat(), "style": style,
             "tokens_in": tokens_in, "tokens_out": tokens_out,
             "total_tokens": tokens_in + tokens_out, **cost}
    try:
        row2 = await _settings(db, target_id)
        if row2 is None:
            row2 = StudentStudySettings(student_id=target_id,
                                        ai_adjustments={})
            db.add(row2)
            await db.flush()
        adjustments = dict(row2.ai_adjustments or {})
        personal = dict(adjustments.get(PERSONAL_KEY) or {})
        used_now = (int(personal.get("count") or 0)
                    if personal.get("date") == today.isoformat() else 0)
        cache = dict(personal.get("cache") or {})
        cache[data_hash] = entry
        # Keep only today's cache entries (hash embeds the date).
        cache = {k: v for k, v in cache.items()
                 if isinstance(v, dict)
                 and v.get("date") == today.isoformat()}
        history = list(personal.get("history") or [])
        history.append({k: entry[k] for k in
                        ("date", "style", "model", "tokens_in",
                         "tokens_out", "total_tokens", "cost_usd",
                         "cost_bdt")})
        adjustments[PERSONAL_KEY] = {
            "date": today.isoformat(), "count": used_now + 1,
            "cache": cache, "history": history[-200:]}
        row2.ai_adjustments = adjustments
        await db.commit()
        quota = {"limit": PERSONAL_DAILY_LIMIT,
                 "used_today": used_now + 1,
                 "remaining": max(0, PERSONAL_DAILY_LIMIT - used_now - 1)}
    except Exception:
        logger.exception("daily note personal: cache/history record failed")
        await db.rollback()
    try:
        from core.chat.service import ChatService

        await ChatService(db).record_usage(
            target_id, tokens=tokens_in + tokens_out, count_message=False)
    except Exception:
        logger.exception("daily note personal: record_usage failed")
    return {**entry, "styles": list(PERSONAL_STYLES),
            "generated_by": "deepseek", "cached": False,
            "is_demo_sample": False, "fallback_reason": None,
            "quota": quota}


async def _note_for(db: AsyncSession, current_user: User,
                    student_id: uuid.UUID, today: date,
                    persist: bool) -> dict[str, Any]:
    is_demo_sample = bool(getattr(current_user, "is_demo", False)) \
        and student_id == current_user.id
    row = None if is_demo_sample else await _settings(db, student_id)
    state = ((row.ai_adjustments or {}).get(STUDY_LOOP_KEY)
             if row is not None else None)
    progress = [] if is_demo_sample else await _progress(
        db, student_id, today - timedelta(days=7))
    # Display name/class come from the signed-in user when it is their own
    # note; for a linked parent view we do not leak extra profile fields.
    own = student_id == current_user.id
    enabled = True
    if row is not None:
        enabled = bool((row.ai_adjustments or {}).get(ENABLED_KEY, True))
    if not enabled:
        return {"date": today.isoformat(), "student_id": str(student_id),
                "is_demo_sample": False, "generated_by": "deterministic",
                "ai_tokens": 0, "cost_usd": 0.0, "enabled": False,
                "size_bytes": 0, "markdown": "", "sections": {}}
    mistakes = (((row.ai_adjustments or {}).get(MISTAKES_KEY) or [])
                if row is not None else [])
    note = build_note(
        mistakes=[m for m in mistakes if isinstance(m, dict)],
        student_id=student_id,
        display_name=current_user.display_name if own else "",
        class_level=(current_user.class_level if own else None)
        or (state or {}).get("class_level"),
        locale=current_user.locale or "bn",
        today=today, state=state, progress=progress,
        is_demo_sample=is_demo_sample,
    )
    style = str((row.ai_adjustments or {}).get(STYLE_KEY) or "bullet") \
        if row is not None else "bullet"
    if style not in PERSONAL_STYLES:
        style = "bullet"
    note["style"] = style
    note["personal"] = await _personal_layer(
        db, current_user=current_user, target_id=student_id, row=row,
        state=state,
        mistakes=[m for m in mistakes if isinstance(m, dict)],
        note=note, today=today, style=style)
    note["ai_tokens"] = int(note["personal"].get("tokens_in") or 0) \
        + int(note["personal"].get("tokens_out") or 0)
    note["cost_usd"] = float(note["personal"].get("cost_usd") or 0.0)
    note["cost_bdt"] = float(note["personal"].get("cost_bdt") or 0.0)
    note["generated_by"] = ("deterministic+deepseek_personal"
                            if note["personal"].get("markdown")
                            and not note["personal"].get("is_demo_sample")
                            else "deterministic")
    note["size_bytes"] = len(note["markdown"].encode("utf-8"))
    if persist and row is not None and not is_demo_sample:
        adjustments = dict(row.ai_adjustments or {})
        snapshots = dict(adjustments.get(STATE_KEY) or {})
        if snapshots.get(today.isoformat()) != note["markdown"]:
            snapshots[today.isoformat()] = note["markdown"]
            for old in sorted(snapshots)[:-MAX_SNAPSHOTS]:
                del snapshots[old]
            adjustments[STATE_KEY] = snapshots
            row.ai_adjustments = adjustments  # reassign: JSONB change tracked
            await db.commit()
    return note


@router.get("/daily-notes/today", response_model=dict[str, Any])
async def daily_note_today(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    student_id: uuid.UUID | None = Query(None),
) -> dict[str, Any]:
    """Today's deterministic note for this student (own data only)."""
    target_id = await resolve_student_id(current_user, db, student_id)
    return await _note_for(db, current_user, target_id, _today(), persist=True)


@router.put("/daily-notes/settings", response_model=dict[str, Any])
async def daily_note_settings(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    payload: dict[str, Any] = Body(...),
    student_id: uuid.UUID | None = Query(None),
) -> dict[str, Any]:
    """On/off + personal-layer style. Base note 0 tokens; personal capped."""
    target_id = await resolve_student_id(current_user, db, student_id)
    enabled = bool(payload.get("enabled", True))
    style = str(payload.get("style") or "bullet")
    if style not in PERSONAL_STYLES:
        style = "bullet"
    if getattr(current_user, "is_demo", False) and target_id == current_user.id:
        return {"enabled": enabled, "style": style,
                "styles": list(PERSONAL_STYLES), "ai_tokens": 0,
                "cost_usd": 0.0, "is_demo_sample": True}
    row = await _settings(db, target_id)
    if row is None:
        row = StudentStudySettings(student_id=target_id, ai_adjustments={})
        db.add(row)
    adjustments = dict(row.ai_adjustments or {})
    adjustments[ENABLED_KEY] = enabled
    if "style" in payload:
        adjustments[STYLE_KEY] = style
    else:
        style = str(adjustments.get(STYLE_KEY) or "bullet")
    row.ai_adjustments = adjustments
    await db.commit()
    return {"enabled": enabled, "style": style,
            "styles": list(PERSONAL_STYLES), "ai_tokens": 0,
            "cost_usd": 0.0, "is_demo_sample": False}


@router.get("/daily-notes/history", response_model=dict[str, Any])
async def daily_note_history(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    student_id: uuid.UUID | None = Query(None),
    days: int = Query(7, ge=1, le=60),
) -> dict[str, Any]:
    """Stored daily-note snapshots, newest first (today generated live)."""
    target_id = await resolve_student_id(current_user, db, student_id)
    today = _today()
    note = await _note_for(db, current_user, target_id, today, persist=True)
    items = [{"date": note["date"], "markdown": note["markdown"],
              "is_demo_sample": note["is_demo_sample"]}]
    if not note["is_demo_sample"]:
        row = await _settings(db, target_id)
        snapshots = ((row.ai_adjustments or {}).get(STATE_KEY) or {}
                     if row is not None else {})
        cutoff = (today - timedelta(days=days)).isoformat()
        for day in sorted(snapshots, reverse=True):
            if day == today.isoformat() or day < cutoff:
                continue
            items.append({"date": day, "markdown": snapshots[day],
                          "is_demo_sample": False})
    return {"student_id": str(target_id), "total": len(items),
            "items": items[:days]}


@router.get("/daily-notes/{note_date}", response_model=dict[str, Any])
async def daily_note_on(
    note_date: date,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    student_id: uuid.UUID | None = Query(None),
) -> dict[str, Any]:
    """One stored snapshot by date; today is generated live."""
    target_id = await resolve_student_id(current_user, db, student_id)
    today = _today()
    if note_date == today:
        return await _note_for(db, current_user, target_id, today, persist=True)
    row = await _settings(db, target_id)
    snapshots = ((row.ai_adjustments or {}).get(STATE_KEY) or {}
                 if row is not None else {})
    markdown = snapshots.get(note_date.isoformat())
    if not markdown:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "DAILY_NOTE_NOT_FOUND",
                    "message": "No daily note stored for that date."},
        )
    return {"date": note_date.isoformat(), "student_id": str(target_id),
            "is_demo_sample": False, "generated_by": "deterministic",
            "ai_tokens": 0, "markdown": markdown}
