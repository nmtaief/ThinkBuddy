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
import re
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
    usd = (
        max(0, tokens_in) * COST_IN_PER_1M_USD + max(0, tokens_out) * COST_OUT_PER_1M_USD
    ) / 1_000_000
    return {"cost_usd": round(usd, 6), "cost_bdt": round(usd * BDT_PER_USD, 4)}


def _strong_topics(state: Any, limit: Any = 3) -> Any:
    topics = [
        t
        for t in ((state or {}).get("topics") or [])
        if float(t.get("score") or 0) >= 75 and int(t.get("answered") or 0) >= 5
    ]
    topics.sort(key=lambda t: -float(t.get("score") or 0))
    return topics[:limit]


def _repeated_questions(state: Any, limit: Any = 5) -> Any:
    nightly = (state or {}).get("nightly") or {}
    signals = nightly.get("signals") or {} if isinstance(nightly, dict) else {}
    chat = signals.get("chat") or {}
    repeated = chat.get("repetitive") or []
    out: list[Any] = []
    for entry in repeated[:limit]:
        if isinstance(entry, dict) and entry.get("question"):
            out.append(
                {"question": str(entry["question"])[:160], "count": int(entry.get("count") or 0)}
            )
    return out


def personal_signals(
    *, state: Any, mistakes: Any, tasks: Any, weak: Any, locale: Any, topper_parts: Any = None
) -> Any:
    """Compact own-student signals for the personal layer (no profile)."""

    def topic(t: Any) -> Any:
        return {
            "title": t.get("title"),
            "subject": t.get("subject_slug") or t.get("subject"),
            "score": t.get("score"),
            "answered": t.get("answered"),
        }

    return {
        "locale": locale,
        "weak_topics": [topic(t) for t in weak],
        "strong_topics": [topic(t) for t in _strong_topics(state)],
        "today_tasks": [
            {
                "title": t.get("title"),
                "subject": t.get("subject"),
                "kind": t.get("kind"),
                "reason": t.get("reason"),
            }
            for t in tasks[:6]
        ],
        "recent_mistakes": [
            {
                "subject": m.get("subject"),
                "chapter": m.get("chapter"),
                "stem": str(m.get("stem") or "")[:160],
                "date": m.get("date"),
            }
            for m in list(reversed(mistakes or []))[:5]
        ],
        "repeated_questions": _repeated_questions(state),
        # Today's pre-made topper parts: personal layer may only add
        # weakness/style guidance on THESE broad points, never generic.
        "today_parts": [
            {
                "subject": p.get("subject"),
                "chapter": p.get("chapter"),
                "broad_points": [str(b)[:80] for b in (p.get("broad_points") or [])][:5],
            }
            for p in (topper_parts or [])[:3]
        ],
    }


def personal_data_hash(signals: Any, style: Any, today: Any) -> Any:
    raw = json.dumps(
        {"signals": signals, "style": style, "date": today.isoformat()},
        sort_keys=True,
        ensure_ascii=False,
        default=str,
    )
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


_STYLE_INSTRUCTIONS = {
    "short": "Very short: at most 8 lines total.",
    "bullet": "Bullet points only, grouped under the headings.",
    "example": "Example-heavy: one concrete worked example or practice "
    "question with answer for each weak topic (max 2).",
    "simple_bn": "Simple Bangla (Bangla script), easy words, short sentences.",
}


def personal_messages(signals: Any, base_excerpt: Any, style: Any, locale: Any) -> Any:
    language = "Bangla (Bangla script)" if style == "simple_bn" or locale != "en" else "English"
    system = (
        "You write ONE personal layer on top of a school student's daily "
        f"note, in {language}. Use ONLY the student signals and note "
        "excerpt given: never invent marks, dates, or textbook facts "
        "beyond the excerpt. Output markdown with exactly these headings: "
        "## Your focus today / ## One more practice / ## Lighten today. "
        "Your focus today: name the weak topics with their scores and the "
        "one thing to fix first. Extra practice: extra example/practice "
        "for weak topics and recent mistakes only. Skip for now: strong "
        "topics to compress or skip today (say none if there are none). "
        "Name today's chapters/broad points from today_parts in every "
        "section; never write generic advice like 'read the book part "
        "again' or 'recall the main points'. "
        f"Style: {_STYLE_INSTRUCTIONS.get(style, _STYLE_INSTRUCTIONS['bullet'])} "
        "Be concise; this is a revision layer, not an essay."
    )
    payload = {"student_signals": signals, "base_note_excerpt": base_excerpt}
    user = json.dumps(payload, ensure_ascii=False, default=str)
    # Hard input budget: trim the excerpt, never the signals.
    if len(user) > PERSONAL_INPUT_CHAR_BUDGET:
        overflow = len(user) - PERSONAL_INPUT_CHAR_BUDGET
        payload["base_note_excerpt"] = base_excerpt[: max(0, len(base_excerpt) - overflow - 1)]
        user = json.dumps(payload, ensure_ascii=False, default=str)
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def demo_personal_sample(locale: Any, style: Any, state: Any = None) -> Any:
    """Labelled deterministic sample for the demo account (no AI spend).

    Built from the demo routine's own topics/scores: weak topics are
    the focus, and nothing is called strong unless measured >=75.
    """
    topics = list((state or {}).get("topics") or [])
    weak = [
        t for t in topics if int(t.get("answered") or 0) >= 3 and float(t.get("score") or 0) < 60
    ]
    strong = _strong_topics(state)
    en = locale == "en" and style != "simple_bn"
    if en:
        focus = (
            "\n".join(
                f"- **{t.get('title')}** is at {float(t.get('score') or 0):.0f}/100 "
                "in this sample — fix this one first."
                for t in weak[:2]
            )
            or "- Nothing measured weak yet in this sample."
        )
        lighten = (
            "\n".join(
                f"- **{t.get('title')}** is measured strong — light revision only."
                for t in strong[:2]
            )
            or "- No topic is measured strong yet, so nothing is skipped today."
        )
        md = (
            f"## Your focus today\n{focus}\n"
            "## One more practice\n"
            "- Re-do one question from today's weakest topic without looking, then check.\n"
            f"## Lighten today\n{lighten}\n"
        )
    else:
        focus = (
            "\n".join(
                f"- **{t.get('title')}** এই নমুনায় {float(t.get('score') or 0):.0f}/১০০-এ আছে — আগে এটাই ঠিক করো।"
                for t in weak[:2]
            )
            or "- এই নমুনায় এখনো মাপা দুর্বল টপিক নেই।"
        )
        lighten = (
            "\n".join(f"- **{t.get('title')}** মাপা শক্ত — হালকা রিভিশনই যথেষ্ট।" for t in strong[:2])
            or "- এখনো কোনো টপিক মাপা শক্ত নয়, তাই আজ কিছু বাদ নয়।"
        )
        md = (
            f"## আজ তোমার ফোকাস\n{focus}\n"
            "## আরেকটা অনুশীলন\n"
            "- আজকের সবচেয়ে দুর্বল টপিকের একটা প্রশ্ন না দেখে আবার করো, তারপর মিলিয়ে দেখো।\n"
            f"## আজ হালকা রাখো\n{lighten}\n"
        )
    return {
        "markdown": md,
        "style": style,
        "styles": list(PERSONAL_STYLES),
        "generated_by": "demo_sample",
        "cached": True,
        "tokens_in": 0,
        "tokens_out": 0,
        "cost_usd": 0.0,
        "cost_bdt": 0.0,
        "is_demo_sample": True,
        "fallback_reason": "demo_sample_only",
        "quota": {
            "limit": PERSONAL_DAILY_LIMIT,
            "used_today": 0,
            "remaining": PERSONAL_DAILY_LIMIT,
        },
    }


async def _resolve_gateway(db: Any) -> Any:
    """Active LLM gateway (admin DB config first, then env); test seam."""
    try:
        from core.chat.llm import get_active_llm_gateway

        return await get_active_llm_gateway(db)
    except Exception:
        logger.exception("daily note personal: gateway lookup failed")
        return None


def _today() -> date:
    return datetime.now(ZoneInfo("Asia/Dhaka")).date()


async def _settings(db: AsyncSession, student_id: uuid.UUID) -> StudentStudySettings | None:
    return (
        await db.execute(
            select(StudentStudySettings).where(StudentStudySettings.student_id == student_id)
        )
    ).scalar_one_or_none()


async def _progress(db: AsyncSession, student_id: uuid.UUID, since: date) -> list[ProgressDaily]:
    rows = (
        (
            await db.execute(
                select(ProgressDaily)
                .where(ProgressDaily.student_id == student_id, ProgressDaily.date >= since)
                .order_by(ProgressDaily.date.desc())
            )
        )
        .scalars()
        .all()
    )
    return list(rows)


def _weak_topics(state: dict[str, Any] | None, limit: int = 3) -> list[dict[str, Any]]:
    topics = list((state or {}).get("topics") or [])
    topics.sort(key=lambda t: (float(t.get("score") or 0), -int(t.get("answered") or 0)))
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


def _routine_tasks(
    state: dict[str, Any] | None,
    today: date,
    part_progress: dict[str, Any] | None = None,
) -> list[dict[str, Any]]:
    if not state or not state.get("topics"):
        return []
    try:
        from core.planner.study_loop import build_routine

        try:
            from core.revision.topper_parts import attach_parts_to_state

            state = attach_parts_to_state(state, part_progress)
        except Exception as _exc:
            logging.getLogger(__name__).debug("suppressed: %s", _exc)
        routine = build_routine(state, today, days=1)
        return list(routine[0].get("tasks") or []) if routine else []
    except Exception:
        logger.exception("daily notes: study-loop routine unavailable")
        return []


def _study_note_sections(
    tasks: list[dict[str, Any]],
    weak: list[dict[str, Any]],
    mistakes: list[dict[str, Any]],
    class_level: int | None,
    is_demo_sample: bool,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Matched study-note excerpts for today + mistakes with linked notes."""
    try:
        from core.revision.study_notes import matched_note_excerpts, sample_note_excerpts
    except Exception:
        logger.exception("daily notes: study notes unavailable")
        return [], []
    topics = [{"title": t.get("title"), "subject": t.get("subject")} for t in tasks] + [
        {"title": t.get("title"), "subject": t.get("subject_slug") or t.get("subject")}
        for t in weak
    ]
    try:
        excerpts = matched_note_excerpts(topics, class_level, MAX_STUDY_NOTE_EXCERPTS)
        if not excerpts and is_demo_sample:
            excerpts = sample_note_excerpts(class_level or 9, MAX_STUDY_NOTE_EXCERPTS)
        listed = []
        for mistake in list(reversed(mistakes))[:MAX_MISTAKES_LISTED]:
            linked = matched_note_excerpts(
                [{"title": mistake.get("chapter"), "subject": mistake.get("subject")}],
                class_level,
                1,
                max_chars=300,
            )
            listed.append(
                {
                    **mistake,
                    "note_id": linked[0]["note_id"] if linked else None,
                    "note_title": linked[0]["title"] if linked else None,
                    "note_excerpt": linked[0]["excerpt"] if linked else "",
                }
            )
        return excerpts, listed
    except Exception:
        logger.exception("daily notes: study-note matching failed")
        return [], []


# ---------------------------------------------------------------------------
# Beautiful topic-note rendering (2026-12-23 redesign)
# Today's Note is a STUDY note on today's topics -- not a report. Raw
# extractive bullets are cleaned (OCR junk, duplicates, generic warnings
# dropped) and laid out as: why today -> core concepts -> definitions &
# formulas -> worked example -> common mistakes -> quick revision ->
# practice (answers hidden in an appendix).
# ---------------------------------------------------------------------------

_JUNK_RE = re.compile(
    r"(generic study warning|not from the textbook|chapter opening|"
    r"note_id:|ACME|�|\b\w{1,2}ের\s*$)",
    re.I,
)
_SECTION_KEYS = (
    ("core", ("key concept", "core concept", "মূল ধারণা")),
    ("defs", ("definition", "formula", "rules", "সংজ্ঞা", "সূত্র")),
    ("example", ("worked example", "example", "important question", "উদাহরণ", "গুরুত্বপূর্ণ প্রশ্ন")),
    ("mistakes", ("common mistake", "mistake", "সাধারণ ভুল", "ভুল")),
    ("revision", ("quick revision", "revision", "রিভিশন", "মনে রাখ")),
)


def _clean_bullet(text: str) -> str:
    text = re.sub(r"\s+", " ", str(text or "")).strip(" -•*")
    text = re.sub(r"^⚠️\s*", "", text)
    return text


def _good_bullet(text: str) -> bool:
    if len(text) < 18 or len(text) > 340:
        return False
    if _JUNK_RE.search(text):
        return False
    # OCR garbage: mixed-script tokens, random latin caps inside Bangla,
    # fragments like "kG -৯পরিফেরা ... ARCHES!" / "Fc পথ =". Real
    # acronyms (NCTB/DNA/SSC) are not garbage -- the old caps rule
    # dropped legit bullets and thinned Today's Note.
    from core.revision.study_notes import _is_ocr_noise

    if _is_ocr_noise(text):
        return False
    if re.search(r"\s=\s*$", text) or text.count("!") >= 2:
        return False
    letters = sum(ch.isalpha() for ch in text)
    if letters < len(text) * 0.55:  # OCR symbol soup
        return False
    if text.count("।") + text.count(".") > 6:  # run-on paragraph blob
        return False
    return True


def parse_note_sections(markdown: str) -> dict[str, list[str]]:
    """Split a study-note markdown into clean section bullet lists."""
    sections: dict[str, list[str]] = {k: [] for k, _ in _SECTION_KEYS}
    current = "core"
    seen: set[str] = set()
    for raw in (markdown or "").splitlines():
        line = raw.strip()
        if line.startswith("## "):
            head = line[3:].lower()
            current = "core"
            for key, needles in _SECTION_KEYS:
                if any(n in head for n in needles):
                    current = key
                    break
            continue
        if line.startswith("#") or line.startswith("**Class"):
            continue
        if line.startswith(("- ", "* ", "• ")):
            bullet = _clean_bullet(line[2:])
        elif re.match(r"^\d+[.)]\s", line):
            bullet = _clean_bullet(re.sub(r"^\d+[.)]\s*", "", line))
        else:
            continue
        key = bullet.lower()[:80]
        if key in seen or not _good_bullet(bullet):
            continue
        seen.add(key)
        sections[current].append(bullet)
    return sections


# Teacher-style enrichment: a note must teach, not just list. Definitions
# are never empty -- a small own-words glossary covers common topics, and
# otherwise the definition is built from the note's own core concept.
_GLOSSARY = [
    (
        ("pressure", "চাপ"),
        "**Pressure** is the force acting on each unit area of a surface: "
        "the same push spread over a smaller area gives more pressure.",
        "**চাপ** হলো কোনো পৃষ্ঠের প্রতি একক ক্ষেত্রফলের উপর ক্রিয়াশীল বল: "
        "একই ধাক্কা ছোট ক্ষেত্রফলে পড়লে চাপ বেশি হয়।",
        "Think of a knife and a spoon with the same push: the knife edge is "
        "tiny, so its pressure is huge and it cuts; a camel's wide feet "
        "spread its weight, so it does not sink in sand.",
        "ছুরি আর চামচে একই ধাক্কা দাও: ছুরির ধার খুব ছোট, তাই চাপ বিশাল, "
        "কেটে যায়; উটের চওড়া পা ওজন ছড়িয়ে দেয়, তাই বালিতে ডোবে না।",
        "Memory trick: **P = F / A** -- Pressure is Force shared by Area. Area down, pressure up.",
        "মনে রাখো: **P = F / A** — চাপ হলো ক্ষেত্রফলে ভাগ করা বল। ক্ষেত্রফল কমলে চাপ বাড়ে।",
    ),
    (
        ("force", "বল"),
        "**Force** is a push or a pull that can start, stop, speed up, slow "
        "down or change the direction of motion. Its unit is the newton (N).",
        "**বল** হলো ধাক্কা বা টান, যা গতি শুরু, বন্ধ, দ্রুত, ধীর বা দিক বদলাতে পারে। এর একক নিউটন (N)।",
        "No push or pull, no change: a still ball stays still until a force acts on it.",
        "ধাক্কা বা টান না থাকলে বদল নেই: স্থির বল স্থিরই থাকে, বল প্রয়োগ করলেই নড়ে।",
        "Memory trick: force = push/pull; always ask 'which way?'",
        "মনে রাখো: বল মানেই ধাক্কা/টান; সবসময় ভাবো 'কোন দিকে?'",
    ),
    (
        ("algebraic formula", "বীজগণিতীয় সূত্র", "algebra"),
        "An **algebraic formula** is a memorised pattern that replaces a long "
        "multiplication or factorisation with one short, reliable step.",
        "**বীজগণিতীয় সূত্র** হলো মুখস্থ প্যাটার্ন, যা লম্বা গুণ বা উৎপাদকের বদলে একটা ছোট নির্ভরযোগ্য ধাপ দেয়।",
        "Like a shortcut road: (a + b)² looks long, but the pattern "
        "a² + 2ab + b² takes you there in seconds.",
        "শর্টকাট রাস্তার মতো: (a + b)² লম্বা দেখালেও a² + 2ab + b² প্যাটার্নে সেকেন্ডে পৌঁছে যাও।",
        "Memory trick: square, double-product, square -- the middle 2ab "
        "is the bridge, never drop it.",
        "মনে রাখো: বর্গ, দ্বিগুণ গুণফল, বর্গ — মাঝের 2ab হলো সেতু, কখনো বাদ নয়।",
    ),
    (
        ("photosynthesis", "সালোকসংশ্লেষণ"),
        "**Photosynthesis** is how green plants make food: using sunlight, "
        "water and carbon dioxide to produce glucose and release oxygen.",
        "**সালোকসংশ্লেষণ** হলো সবুজ উদ্ভিদের খাদ্য তৈরির প্রক্রিয়া: "
        "সূর্যের আলো, পানি ও কার্বন ডাই-অক্সাইড দিয়ে গ্লুকোজ তৈরি হয়, "
        "অক্সিজেন বের হয়।",
        "A leaf is a tiny kitchen: sunlight is the stove, water and air are "
        "the ingredients, glucose is the cooked food.",
        "পাতা হলো ছোট রান্নাঘর: সূর্যের আলো চুলা, পানি আর বাতাস উপকরণ, গ্লুকোজ রান্না করা খাবার।",
        "Memory trick: light + water + CO₂ in, food + oxygen out.",
        "মনে রাখো: আলো + পানি + CO₂ ঢোকে, খাদ্য + অক্সিজেন বের হয়।",
    ),
    (
        ("velocity", "বেগ"),
        "**Velocity** is speed in a particular direction: displacement divided by time, v = s / t.",
        "**বেগ** হলো নির্দিষ্ট দিকে দ্রুতি: সরণ ভাগ সময়, v = s / t।",
        "Speed says how fast; velocity also says which way -- 40 km/h north "
        "is velocity, 40 km/h alone is only speed.",
        "দ্রুতি বলে কত জোরে; বেগ দিকও বলে — উত্তরে ৪০ km/h হলো বেগ, শুধু ৪০ km/h হলো দ্রুতি।",
        "Memory trick: velocity = speed + direction.",
        "মনে রাখো: বেগ = দ্রুতি + দিক।",
    ),
    (
        ("acceleration", "ত্বরণ"),
        "**Acceleration** is how fast velocity changes: change in velocity "
        "divided by time, a = (v − u) / t.",
        "**ত্বরণ** হলো বেগ কত দ্রুত বদলায়: বেগের পরিবর্তন ভাগ সময়, a = (v − u) / t।",
        "A rickshaw starting from rest and speeding up is accelerating; "
        "braking is negative acceleration.",
        "থামা রিকশা চলতে শুরু করে গতি বাড়ালে ত্বরণ; ব্রেক করলে ঋণাত্মক ত্বরণ।",
        "Memory trick: final minus initial, divided by time.",
        "মনে রাখো: শেষ বেগ বিয়োগ আদি বেগ, ভাগ সময়।",
    ),
    (
        ("subset", "উপসেট"),
        "A **subset** is a set whose every element also belongs to another set, written A ⊆ B.",
        "**উপসেট** হলো এমন সেট যার প্রতিটি উপাদান অন্য সেটেও আছে, লেখা হয় A ⊆ B।",
        "If every student of class 8-A is also a student of the school, "
        "8-A is a subset of the school set.",
        "অষ্টম শ্রেণির সব ছাত্রই স্কুলের ছাত্র হলে অষ্টম শ্রেণি স্কুল সেটের উপসেট।",
        "Memory trick: subset = fully inside, nothing sticks out.",
        "মনে রাখো: উপসেট মানে পুরোপুরি ভিতরে, কিছুই বাইরে নয়।",
    ),
    (
        ("percentage", "শতকরা"),
        "**Percentage** means 'out of 100': 25% is 25 parts out of every 100.",
        "**শতকরা** মানে 'প্রতি ১০০-তে': ২৫% হলো প্রতি ১০০ ভাগের ২৫ ভাগ।",
        "Marks out of 100 are already percentages; out of 50, double them.",
        "১০০-তে পাওয়া নম্বরই শতকরা; ৫০-তে পেলে দ্বিগুণ করলেই শতকরা।",
        "Memory trick: percent = per hundred, always divide by 100 first.",
        "মনে রাখো: শতকরা মানেই প্রতি শতে, আগে ১০০ দিয়ে ভাগ।",
    ),
    (
        ("cell", "কোষ"),
        "A **cell** is the smallest structural and functional unit of a living organism.",
        "**কোষ** হলো জীবদেহের সবচেয়ে ছোট গাঠনিক ও কার্যকরী একক।",
        "Like one brick in a wall: millions of cells together build the "
        "whole body, each doing its own job.",
        "দেয়ালের একটা ইটের মতো: লক্ষ লক্ষ কোষ মিলে পুরো দেহ, প্রতিটা নিজের কাজ করে।",
        "Memory trick: cell = smallest living unit.",
        "মনে রাখো: কোষ = জীবনের সবচেয়ে ছোট একক।",
    ),
    (
        ("electric current", "তড়িৎ প্রবাহ", "current electricity"),
        "**Electric current** is the rate of flow of electric charge through "
        "a conductor, I = Q / t, measured in amperes (A).",
        "**তড়িৎ প্রবাহ** হলো পরিবাহীর মধ্য দিয়ে তড়িৎ আধানের প্রবাহের হার, I = Q / t, একক অ্যাম্পিয়ার (A)।",
        "Like water in a pipe: more charge passing each second means a bigger current.",
        "পাইপে পানির মতো: প্রতি সেকেন্ডে বেশি আধান গেলেই প্রবাহ বেশি।",
        "Memory trick: current = charge per second.",
        "মনে রাখো: প্রবাহ = প্রতি সেকেন্ডে আধান।",
    ),
]

_SYMBOL_MEANINGS = [
    (
        "P = F / A",
        ["P = pressure (Pa)", "F = force (N)", "A = area (m²)"],
        ["P = চাপ (Pa)", "F = বল (N)", "A = ক্ষেত্রফল (m²)"],
    ),
    (
        "v = s / t",
        ["v = velocity (m/s)", "s = displacement (m)", "t = time (s)"],
        ["v = বেগ (m/s)", "s = সরণ (m)", "t = সময় (s)"],
    ),
    (
        "I = Q / t",
        ["I = current (A)", "Q = charge (C)", "t = time (s)"],
        ["I = প্রবাহ (A)", "Q = আধান (C)", "t = সময় (s)"],
    ),
    (
        "(a + b)",
        ["a and b = the two terms being squared; 2ab = twice their product (the middle term)"],
        ["a ও b = বর্গ করা দুটি পদ; 2ab = তাদের গুণফলের দ্বিগুণ (মাঝের পদ)"],
    ),
]


def _teacher_enrich(sections: Any, title: Any, subject: Any, en: Any) -> Any:
    """Add definition (never empty), symbols, intuition, memory trick."""
    # Glossary match on the TITLE only, whole-token: substring matching
    # put the physics definition of বল (force) into agriculture/Islam/
    # Bangla notes via বলে/বলো, and cell into ICT (audit 2026-12-25).
    hay = str(title or "").lower()

    def _kw(text: str, kw: str) -> bool:
        return bool(
            re.search(
                r"(?<![0-9a-z\u0980-\u09ff])" + re.escape(kw) + r"(?![0-9a-z\u0980-\u09ff])",
                text.lower(),
            )
        )

    match = None
    for entry in _GLOSSARY:
        if any(_kw(hay, k) for k in entry[0]):
            match = entry
            break
    defs = list(sections.get("defs") or [])
    has_def = any(
        any(
            cue in b.lower()
            for cue in (" is ", " means ", "হলো", "কাকে বলে", "per unit", "প্রতি একক")
        )
        and (match is None or any(_kw(b, k) for k in match[0]))
        for b in defs
    )
    if match and not has_def:
        defs.insert(0, match[1] if en else match[2])
    if not defs:
        core = sections.get("core") or []
        if core:
            defs = [f"**{title}**: {core[0]}"]
        else:
            defs = [
                (
                    f"**{title}** — first say in one line what this topic "
                    "means, then learn its formula/rule and one example."
                    if en
                    else f"**{title}** — আগে এক লাইনে বলো এই টপিক মানে কী, "
                    "তারপর সূত্র/নিয়ম আর একটা উদাহরণ শেখো।"
                )
            ]
    joined = " ".join(defs)
    for formula, en_syms, bn_syms in _SYMBOL_MEANINGS:
        if formula in joined:
            for sym in en_syms if en else bn_syms:
                line = ("Symbol: " if en else "চিহ্ন: ") + sym
                if line not in defs:
                    defs.append(line)
    if match:
        intuition = [match[3] if en else match[4]]
        memory = [match[5] if en else match[6]]
    else:
        intuition = [
            (
                "Teach it like a teacher: say the idea in your own "
                "words, connect it to one daily-life example, then "
                "do the formula. If you can explain it simply, you "
                "know it."
                if en
                else "শিক্ষকের মতো বুঝো: নিজের ভাষায় ধারণাটা বলো, "
                "দৈনন্দিন জীবনের একটা উদাহরণে মেলাও, তারপর সূত্রে "
                "যাও। সহজে বোঝাতে পারলেই শেখা হয়েছে।"
            )
        ]
        memory = [
            (
                "Memory trick: definition in one line + formula + one "
                "example — repeat this trio out loud twice."
                if en
                else "মনে রাখার কৌশল: এক লাইনে সংজ্ঞা + সূত্র + একটা উদাহরণ — এই তিনটা মুখে দুইবার বলো।"
            )
        ]
    sections = dict(sections)
    sections["defs"] = defs
    sections["intuition"] = intuition
    sections["memory"] = memory
    return sections


def _hsc_full_notes(topics: Any, class_level: Any, limit: Any) -> Any:
    """HSC/admission (11-13) original notes matched by subject/title."""
    try:
        from core.hsc.router import hsc_notes
    except Exception:
        return []
    out: list[Any] = []
    used: set[Any] = set()
    for topic in topics:
        if len(out) >= limit:
            break
        rows = hsc_notes(class_level=class_level, subject=topic.get("subject")) or []
        title = str(topic.get("title") or "").lower()
        best = None
        for row in rows:
            if row.get("id") in used:
                continue
            hay = f"{row.get('chapter', '')} {row.get('title', '')}".lower()
            score = sum(1 for w in title.split() if len(w) > 3 and w in hay)
            if best is None or score > best[0]:
                best = (score, row)
        if best is None or best[0] == 0:
            # No title overlap at all: serving the first row of the
            # subject is a wrong-chapter note. Omit honestly instead.
            continue
        row = best[1]
        used.add(row.get("id"))
        out.append(
            {
                "note_id": row.get("id"),
                "title": row.get("title"),
                "subject": row.get("subject"),
                "chapter": row.get("chapter"),
                "part": row.get("part"),
                "class": class_level,
                "thin": False,
                "source_pages": [],
                "markdown": row.get("markdown", ""),
                "excerpt": "",
                "task_title": topic.get("title"),
                "task_reason": topic.get("reason"),
                "task_kind": topic.get("kind"),
                "task_minutes": topic.get("minutes"),
            }
        )
    return out


def _topic_notes(tasks: Any, weak: Any, class_level: Any, limit: Any) -> Any:
    topics = [
        {
            "id": t.get("topic_id"),
            "title": t.get("title"),
            "subject": t.get("subject"),
            "subject_slug": t.get("subject_slug"),
            "reason": t.get("reason"),
            "kind": t.get("kind"),
            "minutes": t.get("minutes"),
        }
        for t in tasks
    ]
    # Routine only: weak topics are woven into "why today"/practice,
    # never added as note sections — Today's Note must follow today's
    # routine, not a weak chapter scheduled another day.
    if class_level is not None and class_level >= 11:
        notes = _hsc_full_notes(topics, class_level, limit)
        if notes:
            return notes
    try:
        from core.revision.study_notes import matched_full_notes

        return matched_full_notes(topics, class_level, limit)
    except Exception:
        logger.exception("daily notes: full-note matching failed")
        return []


def _style_part_markdown(markdown: str, style: str) -> str:
    """Apply the chosen note style to a pre-made part note.

    Part markdown was inserted verbatim, so Short/Bullet/Examples/
    Simple Bangla all looked identical. Cap bullets per section by
    style; Examples keeps worked-example/check sections fuller.
    """
    caps = {"short": 2, "bullet": 5, "example": 2, "simple_bn": 4}.get(style, 5)
    out: list[str] = []
    section = ""
    count = 0
    for line in (markdown or "").splitlines():
        if line.startswith("#"):
            section = line.lower()
            count = 0
            out.append(line)
            continue
        is_bullet = line.lstrip().startswith(("- ", "* ", "• ")) or bool(
            re.match(r"^\d+[.)]\s", line.strip())
        )
        if is_bullet:
            cap = caps
            if style == "example" and any(
                k in section for k in ("example", "উদাহরণ", "check", "যাচাই", "practice", "অনুশীলন")
            ):
                cap = 6
            count += 1
            if count > cap:
                continue
        out.append(line)
    return "\n".join(out).strip() + "\n"


def build_note(
    *,
    student_id: uuid.UUID,
    display_name: str,
    class_level: int | None,
    locale: str,
    today: date,
    state: dict[str, Any] | None,
    progress: list[ProgressDaily],
    is_demo_sample: bool = False,
    mistakes: list[dict[str, Any]] | None = None,
    style: str = "bullet",
    part_progress: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Beautiful topic study note. Deterministic, 0 AI tokens.

    Structure: title + today's topics -> why today -> one section per
    routine topic (core concepts / definitions & formulas / worked
    example / common mistakes / quick revision) -> practice with
    answers hidden in an appendix. Weakness focus and recent mistakes
    are woven in naturally; no plan/progress/stats report, no raw
    excerpt blobs, no note_ids.
    """
    en = locale == "en" and style != "simple_bn"
    if is_demo_sample and not (state or {}).get("topics"):
        from core.planner.study_loop_router import _demo_sample_state

        state = _demo_sample_state()
    weak = _weak_topics(state)
    due = _due_topics(state, today)
    # Routine class is authoritative: profile class can lag a re-setup,
    # and matching notes in the wrong class returns nothing/generic.
    if state and state.get("class_level"):
        class_level = int(state["class_level"])
    tasks = _routine_tasks(state, today, part_progress)
    exam_date = (state or {}).get("exam_date")
    days_to_exam = None
    if exam_date:
        try:
            days_to_exam = (date.fromisoformat(str(exam_date)) - today).days
        except ValueError:
            days_to_exam = None
    # Cover every routine task (up to 6 sections): the old cap of 3
    # silently omitted the 4th+ topic from Today's Note.
    limit = 3 if style == "short" else 6
    # Today's Note = today's routine part notes (pre-made topper notes,
    # 0 tokens). Fall back to matched full notes only if no part matches.
    part_notes = []
    if True:  # demo too: read-only datasets, note follows demo routine
        try:
            from core.revision.topper_parts import todays_part_notes

            part_notes = todays_part_notes(tasks, class_level, "en" if en else "bn", limit)
        except Exception:
            logger.exception("daily notes: topper part notes failed")
    # Part notes may cover only some tasks; supplement the rest with
    # matched study notes instead of dropping those topics entirely
    # (old code suppressed ALL matched notes when any part matched).
    covered = {str(part.get("task_title") or "") for part in part_notes}
    uncovered = [t for t in tasks if str(t.get("title") or "") not in covered]
    notes = _topic_notes(uncovered, weak, class_level, limit) if uncovered else []
    # Practice cards only from TODAY'S routine subjects. Unfiltered
    # daily cards leaked random subjects (accounting/agriculture/arts
    # for a science student) as generic "recall the main points".
    from core.curriculum.nctb_subjects import normalize_subject_slug

    task_subjects = []
    for t in tasks:
        slug = normalize_subject_slug(t.get("subject_slug") or t.get("subject"))
        if slug and slug not in task_subjects:
            task_subjects.append(slug)
    cards = []
    if not part_notes:
        for slug in task_subjects[:3]:
            cards += daily_cards(
                student_id, class_level or (9 if is_demo_sample else None), slug, 2, today
            )
        cards = [c for c in cards if "মূল পয়েন্টগুলো মনে করো" not in str(c.get("front"))]
        cards = cards[:4]

    per_section = {"short": 3, "bullet": 6, "example": 2, "simple_bn": 4}.get(style, 6)
    topic_names = [f"{p['subject'].replace('_', ' ').title()} · {p['title']}" for p in part_notes]
    for note in notes:
        label = note.get("chapter") or note.get("title") or ""
        subject = str(note.get("subject") or "").replace("_", " ").title()
        topic_names.append(f"{subject} · {label}" if subject else label)

    lines: list[str] = []
    lines.append(f"# {"Today's Note" if en else 'আজকের নোট'} — {today.isoformat()}")
    if is_demo_sample:
        lines += [
            "",
            "> **Demo sample.** "
            + (
                "Built from the demo routine below; sign in with your own "
                "account and it follows your routine."
                if en
                else "নিচের ডেমো রুটিন থেকে তৈরি; নিজের অ্যাকাউন্টে সাইন ইন করলে তোমার রুটিন অনুসরণ করবে।"
            ),
        ]
    if display_name:
        lines += ["", (f"Made for {display_name}." if en else f"{display_name}-এর জন্য তৈরি।")]
    if topic_names:
        lines += ["", f"**{"Today's topics" if en else 'আজকের টপিক'}:** " + " — ".join(topic_names)]
    if days_to_exam is not None and 0 <= days_to_exam <= 60:
        lines.append(
            f"*{days_to_exam} "
            + (
                "days to your exam — small daily wins count.*"
                if en
                else "দিন বাকি পরীক্ষার — প্রতিদিনের ছোট জয়ই বড় হয়।*"
            )
        )

    # Why today: reasons + weakness, in plain words.
    why: list[str] = []
    for task in tasks[:6]:
        if task.get("reason"):
            why.append(f"**{task.get('title')}** — {task['reason']}")
    for topic in weak[:2]:
        score = float(topic.get("score") or 0)
        if int(topic.get("answered") or 0) >= 3 and score < 60:
            why.append(
                f"**{topic.get('title')}** "
                + (
                    f"is at {score:.0f}/100 right now, so it gets extra care below."
                    if en
                    else f"এখন {score:.0f}/১০০-এ আছে, তাই নিচে এটাতে বাড়তি যত্ন দেওয়া হয়েছে।"
                )
            )
    for topic in due[:2]:
        why.append(
            f"**{topic.get('title')}** "
            + (
                "is due for revision today — spacing beats cramming."
                if en
                else "আজ রিভিশনের সময় — অল্প অল্প করে বারবার পড়াই কাজ করে।"
            )
        )
    if why:
        lines += ["", "## " + ("Why these topics today" if en else "কেন আজ এই টপিক")]
        lines += [f"- {w}" for w in why[:8]]

    practice: list[tuple[str, str]] = []
    headings = {
        "core": "Core concepts" if en else "মূল ধারণা",
        "defs": "Definitions & formulas" if en else "সংজ্ঞা ও সূত্র",
        "intuition": "Teacher's intuition" if en else "শিক্ষকের মতো বুঝো",
        "example": "Worked example" if en else "উদাহরণ",
        "memory": "Memory trick" if en else "মনে রাখার কৌশল",
        "mistakes": "Common mistakes" if en else "সাধারণ ভুল",
        "revision": "Quick revision" if en else "দ্রুত রিভিশন",
    }
    for part in part_notes:
        md = _style_part_markdown(part.get("markdown", ""), style)
        # Demote part title to section level inside Today's Note.
        md = re.sub(r"^# ", "## ", md, count=1, flags=re.M)
        lines += ["", md.rstrip()]
    for idx, note in enumerate(notes, len(part_notes) + 1):
        subject = str(note.get("subject") or "").replace("_", " ").title()
        chapter = str(note.get("chapter") or note.get("title") or "")
        part_name = str(note.get("part") or "")
        title = chapter
        if (
            part_name
            and part_name.lower() not in chapter.lower()
            and "opening" not in part_name.lower()
        ):
            title = f"{chapter} — {part_name}"
        pages = note.get("source_pages") or []
        page_text = (
            f" · pp. {pages[0]}–{pages[-1]}"
            if len(pages) > 1
            else f" · p. {pages[0]}"
            if pages
            else ""
        )
        lines += ["", f"## {idx}. {subject} — {title}{page_text}"]
        sections = parse_note_sections(note.get("markdown", ""))
        if not any(sections.values()) and note.get("excerpt"):
            sections["core"] = [_clean_bullet(note["excerpt"])]
        sections = _teacher_enrich(sections, title, subject, en)
        for key in ("core", "defs", "intuition", "example", "memory", "mistakes", "revision"):
            bullets = sections.get(key) or []
            if key == "example":
                bullets = bullets[: 6 if style == "example" else 3]
            elif key in ("intuition", "memory"):
                bullets = bullets[:2]
            else:
                bullets = bullets[:per_section]
            if not bullets:
                continue
            lines += ["", f"### {headings[key]}"]
            if key == "revision":
                lines += [f"- [ ] {b}" for b in bullets]
            elif key == "example":
                step = "Step" if en else "ধাপ"
                lines += [f"> {step} {i}: {b}" for i, b in enumerate(bullets, 1)]
            elif key in ("intuition", "memory"):
                lines += bullets
            else:
                lines += [f"- {b}" for b in bullets]

    # Recent mistakes woven in as fix-it practice.
    listed_mistakes = []
    for mistake in list(reversed(mistakes or []))[:3]:
        stem = str(mistake.get("stem") or "").strip()
        if stem:
            listed_mistakes.append(mistake)
            practice.append(
                (
                    stem[:220],
                    str(mistake.get("correct_answer") or mistake.get("answer") or "").strip(),
                )
            )
    for card in cards:
        front = str(card.get("front") or card.get("topic") or "").strip()
        back = "; ".join(card.get("back_points") or [])
        if front and back:
            practice.append((front, back))
    practice = [(q, a) for q, a in practice if q][:5]
    if practice:
        lines += [
            "",
            "## " + ("Practice — try before you peek" if en else "অনুশীলন — আগে নিজে চেষ্টা করো"),
        ]
        lines += [f"{i}. {q}" for i, (q, _a) in enumerate(practice, 1)]
        answers = [(i, a) for i, (_q, a) in enumerate(practice, 1) if a]
        if answers:
            lines += ["", "<details>", f"<summary>{'Answers' if en else 'উত্তর'}</summary>", ""]
            lines += [f"{i}. {a}" for i, a in answers]
            lines += ["", "</details>"]
    if not notes and not part_notes and not practice:
        lines += [
            "",
            "## " + ("Start here" if en else "এখান থেকে শুরু করো"),
            "- "
            + (
                "Set up your syllabus in Plan and "
                "tomorrow's note will be built on your real "
                "topics."
                if en
                else "Plan-এ সিলেবাস সেট আপ করো, কালকের নোট তোমার আসল টপিক দিয়ে তৈরি হবে।"
            ),
        ]
    lines += [
        "",
        "---",
        "*"
        + (
            "Made for you by ThinkBuddy · base note 0 AI tokens"
            if en
            else "ThinkBuddy তোমার জন্য বানিয়েছে · বেস নোটে ০ AI টোকেন"
        )
        + "*",
    ]

    # Sections payload keeps matched study-note excerpts for every
    # task, including ones rendered from part notes above.
    excerpt_notes = notes
    if part_notes and tasks:
        try:
            from core.revision.study_notes import matched_note_excerpts

            excerpt_notes = (
                matched_note_excerpts(
                    [
                        {
                            "title": t.get("title"),
                            "subject": t.get("subject_slug") or t.get("subject"),
                        }
                        for t in tasks
                    ],
                    class_level,
                    limit,
                )
                or notes
            )
        except Exception:
            logger.exception("daily notes: excerpt matching failed")
    study_excerpts = [
        {
            "note_id": n.get("note_id"),
            "title": n.get("title"),
            "subject": n.get("subject"),
            "chapter": n.get("chapter"),
            "part": n.get("part"),
            "class": n.get("class"),
            "thin": n.get("thin"),
            "source_pages": n.get("source_pages") or [],
            "excerpt": n.get("excerpt", ""),
        }
        for n in excerpt_notes
    ]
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
            "weak_topics": [
                {"title": t.get("title"), "subject": t.get("subject"), "score": t.get("score")}
                for t in weak
            ],
            "revision_due": [
                {
                    "title": t.get("title"),
                    "subject": t.get("subject"),
                    "revision_due": t.get("revision_due"),
                }
                for t in due[:5]
            ],
            "card_ids": [c.get("id") for c in cards],
            "study_notes": study_excerpts,
            "topper_parts": [
                {
                    "part_id": p["part_id"],
                    "title": p["title"],
                    "subject": p["subject"],
                    "chapter": p["chapter"],
                    "part_index": p["part_index"],
                    "part_count": p["part_count"],
                    "note_ids": p["note_ids"],
                    "broad_points": p.get("broad_points") or [],
                    "minutes": p["minutes"],
                }
                for p in part_notes
            ],
            "quiz_mistakes": listed_mistakes,
            "strong_topics": [
                {"title": t.get("title"), "subject": t.get("subject"), "score": t.get("score")}
                for t in _strong_topics(state)
            ],
            "repeated_questions": _repeated_questions(state),
            "days_to_exam": days_to_exam,
            "topics": topic_names,
        },
    }


async def _personal_layer(
    db: Any,
    *,
    current_user: Any,
    target_id: Any,
    row: Any,
    state: Any,
    mistakes: Any,
    note: Any,
    today: Any,
    style: Any,
) -> Any:
    """Capped DeepSeek personal layer; deterministic fallback, own data.

    Cache: ai_adjustments[PERSONAL_KEY] keyed by student+date+style+
    data-hash (stored on the student's own settings row). Regeneration
    only happens when the hash changes (new quiz/mistake/style data),
    max PERSONAL_DAILY_LIMIT paid generations per day. Demo and
    parent-view never spend; they get the sample / cached layer only.
    """
    locale = current_user.locale or "bn"
    if bool(getattr(current_user, "is_demo", False)) and target_id == current_user.id:
        return demo_personal_sample(locale, style, state)
    signals = personal_signals(
        state=state,
        mistakes=mistakes,
        tasks=note["sections"].get("tasks") or [],
        weak=[
            {"title": t["title"], "subject": t["subject"], "score": t["score"]}
            for t in note["sections"].get("weak_topics") or []
        ],
        locale=locale,
        topper_parts=note["sections"].get("topper_parts") or [],
    )
    data_hash = personal_data_hash(signals, style, today)
    adjustments = dict(row.ai_adjustments or {}) if row is not None else {}
    personal = dict(adjustments.get(PERSONAL_KEY) or {})
    cache = dict(personal.get("cache") or {})
    used = int(personal.get("count") or 0) if personal.get("date") == today.isoformat() else 0
    quota = {
        "limit": PERSONAL_DAILY_LIMIT,
        "used_today": used,
        "remaining": max(0, PERSONAL_DAILY_LIMIT - used),
    }

    def fallback(reason: Any) -> Any:
        return {
            "markdown": "",
            "style": style,
            "styles": list(PERSONAL_STYLES),
            "generated_by": "deterministic_fallback",
            "cached": False,
            "tokens_in": 0,
            "tokens_out": 0,
            "cost_usd": 0.0,
            "cost_bdt": 0.0,
            "is_demo_sample": False,
            "fallback_reason": reason,
            "quota": quota,
        }

    if not any(
        signals.get(k)
        for k in ("weak_topics", "strong_topics", "today_tasks", "recent_mistakes", "today_parts")
    ):
        # No own-student signal yet (setup incomplete): a paid call can
        # only produce generic text. Live bug: 576 tokens spent on an
        # empty note. Deterministic base already tells them to set up.
        return fallback("no_student_signals")
    hit = cache.get(data_hash)
    if isinstance(hit, dict) and hit.get("markdown"):
        return {
            **hit,
            "style": style,
            "styles": list(PERSONAL_STYLES),
            "generated_by": "deepseek",
            "cached": True,
            "tokens_in": 0,
            "tokens_out": 0,
            "cost_usd": 0.0,
            "cost_bdt": 0.0,
            "is_demo_sample": False,
            "fallback_reason": None,
            "quota": quota,
        }
    if target_id != current_user.id:
        return fallback("cached_only_for_viewer")
    if used >= PERSONAL_DAILY_LIMIT:
        return fallback("daily_limit_reached")
    from core.chat.cost_limit import check_cost_limit

    if not (await check_cost_limit(db, target_id))["allowed"]:
        return fallback("monthly_cost_limit_reached")
    gateway = await _resolve_gateway(db)
    if gateway is None:
        return fallback("no_llm_configured")
    model = getattr(gateway, "primary_model", None) or os.getenv("DEEPSEEK_MODEL", "deepseek-chat")
    if not (
        str(model).lower().startswith("deepseek")
        or "deepseek.com" in str(getattr(gateway, "api_base", ""))
    ):
        return fallback("provider_not_deepseek")
    await db.rollback()  # do not hold a DB transaction across the AI call
    try:
        # Excerpt = definition/formula/trap lines from today's part
        # notes, not the title/why header (that produced generic text).
        excerpt_lines = [
            ln
            for ln in note["markdown"].splitlines()
            if any(m in ln for m in ("🔵", "🔴", "⚠️", "সহজ কথায়", "In simple words"))
        ]
        excerpt = "\n".join(excerpt_lines)[:2400] or note["markdown"][:2400]
        result = await gateway.generate_chat(
            personal_messages(signals, excerpt, style, locale),
            timeout=35.0,
            max_tokens=personal_max_tokens(),
        )
    except Exception:
        logger.exception("daily note personal: DeepSeek call failed")
        return fallback("llm_call_failed")
    content = (getattr(result, "content", "") or "").strip()
    result_model = getattr(result, "model", None) or model
    if not content or result_model == "upstream-error" or len(content) < 40:
        return fallback("llm_output_unusable")
    # Generic-output guard: with today's parts known, the layer must
    # name at least one of today's chapters/broad points.
    part_words = [
        str(w)
        for p in signals.get("today_parts") or []
        for w in [p.get("chapter")] + list(p.get("broad_points") or [])
        if w
    ]
    if part_words and not any(w[:24] in content for w in part_words):
        return fallback("llm_output_generic")
    tokens_in = int(getattr(result, "tokens_in", 0) or 0)
    tokens_out = int(getattr(result, "tokens_out", 0) or 0)
    cost = estimate_personal_cost(tokens_in, tokens_out)
    entry = {
        "markdown": content,
        "model": result_model,
        "date": today.isoformat(),
        "style": style,
        "tokens_in": tokens_in,
        "tokens_out": tokens_out,
        "total_tokens": tokens_in + tokens_out,
        **cost,
    }
    try:
        row2 = await _settings(db, target_id)
        if row2 is None:
            row2 = StudentStudySettings(student_id=target_id, ai_adjustments={})
            db.add(row2)
            await db.flush()
        adjustments = dict(row2.ai_adjustments or {})
        personal = dict(adjustments.get(PERSONAL_KEY) or {})
        used_now = (
            int(personal.get("count") or 0) if personal.get("date") == today.isoformat() else 0
        )
        cache = dict(personal.get("cache") or {})
        cache[data_hash] = entry
        # Keep only today's cache entries (hash embeds the date).
        cache = {
            k: v
            for k, v in cache.items()
            if isinstance(v, dict) and v.get("date") == today.isoformat()
        }
        history = list(personal.get("history") or [])
        history.append(
            {
                k: entry[k]
                for k in (
                    "date",
                    "style",
                    "model",
                    "tokens_in",
                    "tokens_out",
                    "total_tokens",
                    "cost_usd",
                    "cost_bdt",
                )
            }
        )
        adjustments[PERSONAL_KEY] = {
            "date": today.isoformat(),
            "count": used_now + 1,
            "cache": cache,
            "history": history[-200:],
        }
        row2.ai_adjustments = adjustments
        await db.commit()
        quota = {
            "limit": PERSONAL_DAILY_LIMIT,
            "used_today": used_now + 1,
            "remaining": max(0, PERSONAL_DAILY_LIMIT - used_now - 1),
        }
    except Exception:
        logger.exception("daily note personal: cache/history record failed")
        await db.rollback()
    try:
        from core.chat.service import ChatService

        await ChatService(db).record_usage(
            target_id,
            tokens=tokens_in + tokens_out,
            count_message=False,
            tokens_in=tokens_in,
            tokens_out=tokens_out,
            paid=True,
        )
    except Exception:
        logger.exception("daily note personal: record_usage failed")
    return {
        **entry,
        "styles": list(PERSONAL_STYLES),
        "generated_by": "deepseek",
        "cached": False,
        "is_demo_sample": False,
        "fallback_reason": None,
        "quota": quota,
    }


async def _note_for(
    db: AsyncSession,
    current_user: User,
    student_id: uuid.UUID,
    today: date,
    persist: bool,
    style_override: str | None = None,
) -> dict[str, Any]:
    is_demo_sample = bool(getattr(current_user, "is_demo", False)) and student_id == current_user.id
    row = None if is_demo_sample else await _settings(db, student_id)
    state = (row.ai_adjustments or {}).get(STUDY_LOOP_KEY) if row is not None else None
    if is_demo_sample:
        # Demo note follows the demo routine (same topics Today shows),
        # never a hardcoded off-routine sample.
        from core.planner.study_loop_router import _demo_sample_state

        state = _demo_sample_state()
    progress = [] if is_demo_sample else await _progress(db, student_id, today - timedelta(days=7))
    # Display name/class come from the signed-in user when it is their own
    # note; for a linked parent view we do not leak extra profile fields.
    own = student_id == current_user.id
    enabled = True
    if row is not None:
        enabled = bool((row.ai_adjustments or {}).get(ENABLED_KEY, True))
    if not enabled:
        return {
            "date": today.isoformat(),
            "student_id": str(student_id),
            "is_demo_sample": False,
            "generated_by": "deterministic",
            "ai_tokens": 0,
            "cost_usd": 0.0,
            "enabled": False,
            "size_bytes": 0,
            "markdown": "",
            "sections": {},
        }
    mistakes = ((row.ai_adjustments or {}).get(MISTAKES_KEY) or []) if row is not None else []
    style = (
        str((row.ai_adjustments or {}).get(STYLE_KEY) or "bullet") if row is not None else "bullet"
    )
    if style not in PERSONAL_STYLES:
        style = "bullet"
    if style_override in PERSONAL_STYLES:
        style = style_override
    note = build_note(
        style=style,
        mistakes=[m for m in mistakes if isinstance(m, dict)],
        student_id=student_id,
        display_name=current_user.display_name if own else "",
        class_level=(current_user.class_level if own else None) or (state or {}).get("class_level"),
        locale=current_user.locale or "bn",
        today=today,
        state=state,
        progress=progress,
        is_demo_sample=is_demo_sample,
        part_progress=(
            ((row.ai_adjustments or {}).get("topper_parts_v1") or {}) if row is not None else {}
        ),
    )
    note["style"] = style
    note["personal"] = await _personal_layer(
        db,
        current_user=current_user,
        target_id=student_id,
        row=row,
        state=state,
        mistakes=[m for m in mistakes if isinstance(m, dict)],
        note=note,
        today=today,
        style=style,
    )
    note["ai_tokens"] = int(note["personal"].get("tokens_in") or 0) + int(
        note["personal"].get("tokens_out") or 0
    )
    note["cost_usd"] = float(note["personal"].get("cost_usd") or 0.0)
    note["cost_bdt"] = float(note["personal"].get("cost_bdt") or 0.0)
    note["generated_by"] = (
        "deterministic+deepseek_personal"
        if note["personal"].get("markdown") and not note["personal"].get("is_demo_sample")
        else "deterministic"
    )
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
    style: str | None = Query(None),
) -> dict[str, Any]:
    """Today's deterministic note for this student (own data only)."""
    target_id = await resolve_student_id(current_user, db, student_id)
    return await _note_for(
        db, current_user, target_id, _today(), persist=True, style_override=style
    )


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
        return {
            "enabled": enabled,
            "style": style,
            "styles": list(PERSONAL_STYLES),
            "ai_tokens": 0,
            "cost_usd": 0.0,
            "is_demo_sample": True,
        }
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
    return {
        "enabled": enabled,
        "style": style,
        "styles": list(PERSONAL_STYLES),
        "ai_tokens": 0,
        "cost_usd": 0.0,
        "is_demo_sample": False,
    }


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
    items = [
        {
            "date": note["date"],
            "markdown": note["markdown"],
            "is_demo_sample": note["is_demo_sample"],
        }
    ]
    if not note["is_demo_sample"]:
        row = await _settings(db, target_id)
        snapshots = (row.ai_adjustments or {}).get(STATE_KEY) or {} if row is not None else {}
        cutoff = (today - timedelta(days=days)).isoformat()
        for day in sorted(snapshots, reverse=True):
            if day == today.isoformat() or day < cutoff:
                continue
            items.append({"date": day, "markdown": snapshots[day], "is_demo_sample": False})
    return {"student_id": str(target_id), "total": len(items), "items": items[:days]}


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
    snapshots = (row.ai_adjustments or {}).get(STATE_KEY) or {} if row is not None else {}
    markdown = snapshots.get(note_date.isoformat())
    if not markdown:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "DAILY_NOTE_NOT_FOUND",
                "message": "No daily note stored for that date.",
            },
        )
    return {
        "date": note_date.isoformat(),
        "student_id": str(target_id),
        "is_demo_sample": False,
        "generated_by": "deterministic",
        "ai_tokens": 0,
        "markdown": markdown,
    }
