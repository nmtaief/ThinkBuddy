"""Revision cards API: static dataset, deterministic daily rotation, 0 AI tokens.

Dataset: core/revision/data/revision_cards.json, generated offline by
scripts/generate_revision_cards.py from the graph v6 export + question
banks. Loaded once per process (REVISION_CARDS_PATH overrides the path).
Auth follows written-questions: any signed-in user may browse cards; the
daily set is seeded by the student's own id, so it is own-data only
(parent/admin must pass a linked student_id, see core.revision.access).
"""

from __future__ import annotations

import collections
import hashlib
import json
import logging
import os
import re
import uuid
from datetime import date, datetime
from pathlib import Path
from typing import Annotated, Any, cast
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth.dependencies import get_current_user
from core.auth.models import User
from core.common.database import get_db_session
from core.revision.access import resolve_student_id

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Revision Cards"])

_DEFAULT_PATH = Path(__file__).resolve().parent / "data" / "revision_cards.json"
_CACHE: dict[str, Any] = {}

_SUBJECT_ALIASES = {
    "maths": "math",
    "mathematics": "math",
    "higher-mathematics": "higher_math",
    "general-science": "science",
    "bangladesh-and-global-studies": "bgs",
    "information-and-communication-technology": "ict",
}


_REREAD_RE = re.compile(r"আবার পড়ে|দেখে নাও|re-?read the (book|textbook)", re.I)
_GENERIC_FRONT_RE = re.compile(r"মূল পয়েন্টগুলো মনে করো")
_QA_BACK_RE = re.compile(r"^প্রশ্ন:\s*(.+?)\s*—\s*উত্তর:\s*(.+)$", re.S)


def _is_garbled(text: str) -> bool:
    """OCR-garbled fragment (audit 2026-12-26: Quick Revision cards
    2-4 had garbled backs). Conservative: replacement chars, symbol
    soup, or Bangla mixed with many short Latin gibberish tokens.
    Legit English/math backs (incl. ___ blanks) must survive."""
    t = str(text or "").strip()
    if not t:
        return True
    if "�" in t or "□" in t:
        return True
    # Stray underscore = OCR break (___ blank and S_n math are fine).
    if re.search(r"[\u0980-\u09ff]_|(?<=\s)_(?=\s)|_(?=\s|$)", t.replace("___", " ")):
        return True
    # ASCII symbol soup only: Bangla combining marks are not symbols.
    symbols = sum(
        1
        for c in t
        if ord(c) < 128
        and not c.isalnum()
        and not c.isspace()
        and c not in ".,;:!?()[]'\"%+-=*/<>°-"
    )
    if symbols / max(len(t), 1) > 0.12:
        return True
    has_bangla = bool(re.search(r"[\u0980-\u09ff]", t))
    latin_tokens = re.findall(r"[A-Za-z]+", t)
    if has_bangla and len(latin_tokens) >= 6 and "=" not in t:
        short = [w for w in latin_tokens if len(w) <= 3]
        # e.g. "হল ies নু] ep gee te FE eed) Eide ed PE eed eee a"
        if len(short) / len(latin_tokens) >= 0.6:
            return True
    # Repeated-token soup.
    words = t.split()
    if len(words) >= 8 and len(set(words)) / len(words) < 0.45:
        return True
    return False


def sanitize_card(row: dict[str, Any]) -> dict[str, Any] | None:
    """Drop/repair weak cards at load (audit: backs that only say
    re-read the book, internal file names as source, ধবনি typo).

    A card survives only with at least one substantive back point.
    Generic fronts backed by a real Q/A pair become that question.
    Internal dataset paths never reach the student as a source.
    """
    card = dict(row)
    for key in ("chapter", "topic", "front"):
        if card.get(key):
            card[key] = str(card[key]).replace("ধবনি", "ধ্বনি")
    if card.get("chapter") and _is_garbled(str(card["chapter"])):
        return None
    backs = [
        str(b).replace("ধবনি", "ধ্বনি").strip()
        for b in card.get("back_points") or []
        if str(b).strip() and not _REREAD_RE.search(str(b)) and not _is_garbled(str(b))
    ]
    if not backs:
        return None
    front = str(card.get("front") or "").strip()
    if _is_garbled(front):
        topic = str(card.get("topic") or card.get("chapter") or "").strip()
        if not topic or _is_garbled(topic):
            return None
        front = f"{topic} — মূল ধারণাটা নিজের ভাষায় বলো।"
    if _GENERIC_FRONT_RE.search(front):
        qa = next((m for b in backs if (m := _QA_BACK_RE.match(b))), None)
        if qa:
            front = qa.group(1).strip()
            backs = [qa.group(2).strip()] + [b for b in backs if not _QA_BACK_RE.match(b)]
        elif sum(len(b) for b in backs) < 40:
            return None  # generic front + thin back teaches nothing
        else:
            topic = str(card.get("topic") or card.get("chapter") or "").strip()
            front = f"{topic} — মূল ধারণাটা নিজের ভাষায় বলো।" if topic else front
    card["front"] = front
    card["back_points"] = backs
    source = str(card.get("source") or "")
    if not source or ":" in source or ".json" in source or "graph-" in source:
        card["source"] = "NCTB textbook"
    return card


def load_cards() -> list[dict[str, Any]]:
    """Load and cache the card dataset; empty list if the file is missing."""
    path = Path(os.getenv("REVISION_CARDS_PATH") or _DEFAULT_PATH)
    cached = _CACHE.get("cards")
    if cached is not None and _CACHE.get("path") == str(path):
        return cast(list[dict[str, Any]], cached)
    cards: list[dict[str, Any]] = []
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        rows = payload.get("cards") if isinstance(payload, dict) else payload
        for row in rows or []:
            if isinstance(row, dict) and row.get("id") and row.get("back_points"):
                clean = sanitize_card(row)
                if clean is not None:
                    cards.append(clean)
    except Exception:
        logger.exception("revision cards dataset failed to load from %s", path)
    # HSC cards are NOT merged here: they live in subject shards and are
    # merged lazily by class/subject in daily/list/meta/get below, so a
    # Class 6-10 request never decodes the HSC corpus.
    _CACHE["path"] = str(path)
    _CACHE["cards"] = cards
    try:
        from core.common.memory import idle_ttl, schedule_idle_unload

        schedule_idle_unload(
            "revision-cards",
            idle_ttl("REVISION_CARDS_IDLE_SECONDS", 900),
            lambda: _CACHE.pop("cards", None),
        )
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)
    return cards


def _norm_subject(subject: str | None) -> str | None:
    if not subject:
        return None
    # Catalog slugs (c9_higher_math, c9_ict_sci) and display names must
    # land on the dataset slug, else routine topics match nothing.
    from core.curriculum.nctb_subjects import normalize_subject_slug

    return normalize_subject_slug(subject) or None


def _filter(
    cards: list[dict[str, Any]],
    class_level: int | None,
    subject: str | None,
    chapter: str | None,
    query: str | None,
) -> list[dict[str, Any]]:
    slug = _norm_subject(subject)
    chapter_norm = " ".join(chapter.lower().replace("ধবনি", "ধ্বনি").split()) if chapter else None
    query_norm = " ".join(query.lower().split()) if query else None
    out = []
    for card in cards:
        if class_level is not None and card.get("class_level") != class_level:
            continue
        if slug:
            card_slug = _norm_subject(str(card.get("subject") or "")) or ""
            # bangla <-> bangla_grammar, english <-> english_grammar
            if not (
                card_slug == slug
                or card_slug.startswith(slug + "_")
                or slug.startswith(card_slug + "_")
            ):
                continue
        card_chapter = str(card.get("chapter", "")).lower().replace("ধবনি", "ধ্বনি")
        if chapter_norm and chapter_norm not in card_chapter and card_chapter not in chapter_norm:
            continue
        if query_norm:
            haystack = " ".join(str(card.get(k, "")) for k in ("chapter", "topic", "front")).lower()
            if query_norm not in haystack:
                continue
        out.append(card)
    return out


def daily_cards(
    student_id: uuid.UUID,
    class_level: int | None,
    subject: str | None,
    limit: int,
    on: date | None = None,
    allowed: set[str] | None = None,
) -> list[dict[str, Any]]:
    """Deterministic per-student daily set: same student+date, same cards.

    Rotation is a stable hash order seeded by student id + Asia/Dhaka date,
    so no state, no randomness and no AI tokens are involved. Subject
    round-robin keeps the set mixed instead of one-subject heavy.
    """
    day = on or datetime.now(ZoneInfo("Asia/Dhaka")).date()
    base = load_cards()
    if class_level is None or class_level >= 11:
        try:
            from core.hsc.router import hsc_cards

            base = base + hsc_cards(class_level, subject)
        except Exception as _exc:
            logging.getLogger(__name__).debug("suppressed: %s", _exc)
    pool = _filter(base, class_level, subject, None, None)
    if class_level == 10:
        # SSC books are Class 9-10 combined: a Class 10 student must
        # revise the Class 9 chapters too, not only the thin Class 10
        # slice of the dataset.
        pool = pool + _filter(base, 9, subject, None, None)
    if allowed is not None:
        from core.revision.personalization import subject_allowed

        pool = [c for c in pool if subject_allowed(c.get("subject"), allowed)]
    if not pool and class_level is not None and class_level < 11 and allowed is None:
        pool = _filter(load_cards(), None, subject, None, None)

    def key(card: dict[str, Any]) -> str:
        raw = f"{student_id}|{day.isoformat()}|{card['id']}"
        return hashlib.sha256(raw.encode()).hexdigest()

    pool.sort(key=key)
    if subject:
        return pool[:limit]
    by_subject: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for card in pool:
        by_subject[str(card.get("subject"))].append(card)
    picked: list[dict[str, Any]] = []
    while len(picked) < limit and by_subject:
        for slug in sorted(by_subject):
            if by_subject[slug] and len(picked) < limit:
                picked.append(by_subject[slug].pop(0))
            if not by_subject[slug]:
                del by_subject[slug]
    return picked


def _mixed_deck(ordered: list[dict[str, Any]], limit: int) -> list[dict[str, Any]]:
    """Subject-mixed Quick Revision deck from personalized order.

    Personalized sorting alone stacked the deck with near-duplicate
    cards from the same chapter/subject (user: Quick Revision panel
    not right). Round-robin by subject, one card per chapter first,
    keeping each subject's strongest card first; fill from the rest
    only when the mixed pass cannot reach the limit."""
    by_subject: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for c in ordered:
        by_subject[str(c.get("subject") or "")].append(c)
    picked: list[dict[str, Any]] = []
    seen_chapters: set[tuple[str, str]] = set()
    # Subjects ordered by their strongest card (personalized order).
    subject_order = list(by_subject.keys())
    while len(picked) < limit:
        progressed = False
        for slug in subject_order:
            if len(picked) >= limit:
                break
            queue = by_subject[slug]
            while queue:
                card = queue.pop(0)
                chapter_key = (slug, str(card.get("chapter") or card.get("topic") or ""))
                if chapter_key in seen_chapters:
                    continue
                seen_chapters.add(chapter_key)
                picked.append(card)
                progressed = True
                break
        if not progressed:
            break
    if len(picked) < limit:
        picked_ids = {c.get("id") for c in picked}
        for c in ordered:
            if len(picked) >= limit:
                break
            if c.get("id") not in picked_ids:
                picked.append(c)
    return picked


@router.get("/revision-cards/meta", response_model=dict[str, Any])
async def revision_cards_meta(
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    """Dataset coverage: totals by class and subject (for filter UI)."""
    cards = load_cards()
    by_class = collections.Counter(c.get("class_level") for c in cards)
    by_subject = collections.Counter(c.get("subject") for c in cards)
    try:
        from core.hsc.router import load_manifest

        for slug, info in load_manifest().get("shards", {}).items():
            by_subject[slug] += info.get("cards", 0)
            for cls, n in info.get("cards_by_class", {}).items():
                by_class[int(cls)] += n
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)
    return {
        "total": sum(by_subject.values()),
        "by_class": {str(k): by_class[k] for k in sorted(by_class, key=lambda v: v or 0)},
        "by_subject": dict(sorted(by_subject.items())),
        "subjects": sorted(by_subject),
        "classes": sorted(k for k in by_class if k is not None),
    }


@router.get("/revision-cards/daily", response_model=dict[str, Any])
async def revision_cards_daily(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    student_id: uuid.UUID | None = Query(None),
    class_level: int | None = Query(None, ge=6, le=13),
    subject: str | None = None,
    limit: int = Query(10, ge=1, le=50),
) -> dict[str, Any]:
    """Today's deterministic card set for this student (demo-safe).

    Class defaults to the student's own class_level; the shared judges'
    demo account (is_demo, often no class) falls back to class 9 so the
    demo always shows a real sample set, flagged is_demo_sample.
    """
    target_id = await resolve_student_id(current_user, db, student_id)
    is_demo_sample = bool(getattr(current_user, "is_demo", False))
    from core.revision.personalization import (
        allowed_subjects,
        load_state,
        order_personalized,
        subject_allowed,
    )

    state = None if is_demo_sample else await load_state(db, target_id)
    effective_class = class_level or (state or {}).get("class_level") or current_user.class_level
    if effective_class is None and is_demo_sample:
        effective_class = 8  # demo sample is Class 8 general, no group split
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    allowed = allowed_subjects(state, effective_class)
    if is_demo_sample:
        # Demo routine covers six subjects; agriculture/arts/home
        # science cards are outside it and must not fill the deck.
        allowed = {"math", "science", "bangla", "english", "ict", "bgs"}
    if subject and not subject_allowed(subject, allowed):
        items = []  # e.g. Science student asking Accounting: honest empty
    elif state:
        # Personalized: due > studied today/yesterday > today/yesterday
        # routine > upcoming > shaky, filler only from own subjects.
        pool = daily_cards(
            target_id,
            effective_class,
            subject,
            max(limit * 6, 60),
            today,
            allowed=allowed,
        )
        ordered = order_personalized(pool, state, effective_class, today, revision_only=True)
        # Revision gate: only due (7+ days studied) or already-studied
        # light cards; light deck is capped small. New material gets
        # no revision cards yet (honest empty, study first).
        eligible = [c for c in ordered if c.get("_basis")]
        has_full = any(c.get("_basis") == "revision_due" for c in eligible)
        deck_limit = limit if has_full else min(limit, 6)
        items = [
            {**c, "basis": c.get("_basis"), "match_score": c.get("_match_score", 0)}
            for c in _mixed_deck(eligible, deck_limit)
        ]
        for c in items:
            c.pop("_basis", None)
            c.pop("_match_score", None)
    else:
        items = daily_cards(target_id, effective_class, subject, limit, today, allowed=allowed)
    from core.planner.calendar_bd import day_info

    return {
        "date": today.isoformat(),
        "student_id": str(target_id),
        "class_level": effective_class,
        "group": (state or {}).get("group"),
        "personalized": bool(state),
        "calendar": day_info(
            today, effective_class, bool((state or {}).get("admission_candidate"))
        ),
        "is_demo_sample": is_demo_sample,
        "total": len(items),
        "items": items,
    }


@router.get("/revision-cards", response_model=dict[str, Any])
async def list_revision_cards(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    class_level: int | None = Query(None, ge=6, le=13),
    subject: str | None = None,
    chapter: str | None = None,
    q: str | None = None,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    """Browse/filter cards. An unmappable subject honestly returns empty."""
    base = load_cards()
    if class_level is None or class_level >= 11:
        try:
            from core.hsc.router import hsc_cards

            base = base + hsc_cards(class_level, subject)
        except Exception as _exc:
            logging.getLogger(__name__).debug("suppressed: %s", _exc)
    cards = _filter(base, class_level, subject, chapter, q)
    if not getattr(current_user, "is_demo", False):
        from core.revision.personalization import (
            allowed_subjects,
            load_state,
            subject_allowed,
        )

        state = await load_state(db, current_user.id)
        allowed = allowed_subjects(
            state,
            class_level or (state or {}).get("class_level") or current_user.class_level,
        )
        cards = [c for c in cards if subject_allowed(c.get("subject"), allowed)]
    return {
        "total": len(cards),
        "items": cards[offset : offset + limit],
        "limit": limit,
        "offset": offset,
    }


@router.get("/revision-cards/{card_id}", response_model=dict[str, Any])
async def get_revision_card(
    card_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    if card_id.startswith("hsc-card-"):
        try:
            from core.hsc.router import hsc_card_by_id

            found = hsc_card_by_id(card_id)
            if found:
                return cast(dict[str, Any], found)
        except Exception as _exc:
            logging.getLogger(__name__).debug("suppressed: %s", _exc)
    for card in load_cards():
        if card.get("id") == card_id:
            return card
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={
            "code": "REVISION_CARD_NOT_FOUND",
            "message": "Revision card not found.",
        },
    )


# ---------------------------------------------------------------------------
# Card marks: POST /revision-cards/{id}/action {action: know|shaky}
# Marks live in StudentStudySettings.ai_adjustments["revision_cards_v1"]
# (no migration). When the card's chapter/topic unambiguously matches one
# study-loop topic, its score/revision due is nudged a little; a card mark
# is self-report, not a quiz, so answered/correct counts are untouched.
# Demo account: ok sample response, never writes.
# ---------------------------------------------------------------------------
from typing import Literal  # noqa: E402

from pydantic import BaseModel  # noqa: E402
from sqlalchemy import select  # noqa: E402

MARKS_KEY = "revision_cards_v1"
STUDY_LOOP_KEY = "study_loop_v1"
MAX_MARKS = 500
KNOW_SCORE_NUDGE = 3.0
SHAKY_SCORE_NUDGE = -5.0


class CardActionIn(BaseModel):
    action: Literal["know", "shaky"]
    student_id: uuid.UUID | None = None  # parent/admin only; students = me


def _norm_text(value: Any) -> str:
    return " ".join(str(value or "").strip().lower().split())


def _subject_compat(card_subject: Any, topic: dict[str, Any]) -> bool:
    """Card subjects are slugs (english_grammar); topic slug may be the
    parent subject (english). Equal or one a ``_``-prefix of the other."""
    card_slug = _norm_subject(str(card_subject or "")) or ""
    for raw in (topic.get("subject_slug"), topic.get("subject")):
        slug = _norm_subject(str(raw or "")) or ""
        if (
            slug
            and card_slug
            and (
                slug == card_slug
                or card_slug.startswith(slug + "_")
                or slug.startswith(card_slug + "_")
            )
        ):
            return True
    return False


def _title_key(value: Any) -> str:
    """Title without chapter prefix/punctuation, Bangla digits folded."""
    import re as _re

    text = _norm_text(value).translate(str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789"))
    # "Unit Eight" must match chapter 8 (audit P1-5).
    for word, digit in {
        "one": "1",
        "two": "2",
        "three": "3",
        "four": "4",
        "five": "5",
        "six": "6",
        "seven": "7",
        "eight": "8",
        "nine": "9",
        "ten": "10",
        "eleven": "11",
        "twelve": "12",
        "thirteen": "13",
        "fourteen": "14",
        "fifteen": "15",
        "sixteen": "16",
        "seventeen": "17",
        "eighteen": "18",
        "nineteen": "19",
        "twenty": "20",
    }.items():
        text = _re.sub(rf"\b{word}\b", digit, text)
    text = _re.sub(r"^(chapter|ch|অধ্যায়|অধ্যায়|unit|lesson|পাঠ)\s*\d+\s*[:.\-–]?\s*", "", text)
    text = _re.sub(r"[^0-9a-z\u0980-\u09ff]+", " ", text)
    return " ".join(text.split())


def match_study_topic(state: dict[str, Any] | None, card: dict[str, Any]) -> dict[str, Any] | None:
    """The single study-loop topic this card belongs to, else None.

    Card chapters are Bangla titles; routine topics carry English
    chapter titles and catalog subject slugs (c9_general_math), so an
    exact-title-only match returned topic_matched=false for real
    cards. Match by compatible subject plus any of: exact title,
    curriculum Bangla/English chapter-title bridge, same chapter
    number, or unique best title-token overlap. Ambiguity = no nudge.
    """
    topics: list[dict[str, Any]] = [
        t for t in (state or {}).get("topics") or [] if _subject_compat(card.get("subject"), t)
    ]
    if not topics:
        return None
    card_titles = {_title_key(card.get("chapter")), _title_key(card.get("topic"))}
    card_titles.discard("")
    # Empty titles ("Unit Eight" strips to "") still match by chapter
    # number below, so do not bail here.

    def _topic_titles(topic: dict[str, Any]) -> set[str]:
        titles = {_title_key(topic.get("title"))}
        try:
            from core.curriculum.nctb_subjects import (
                curriculum_chapter_titles,
                parse_chapter_number,
            )

            chapter_number = parse_chapter_number(
                topic.get("id"), topic.get("title"), topic.get("chapter_number")
            )
            for title in curriculum_chapter_titles(
                (state or {}).get("class_level") or card.get("class_level"),
                topic.get("subject_slug") or topic.get("subject") or card.get("subject"),
                chapter_number,
                topic.get("title"),
            ):
                titles.add(_title_key(title))
        except Exception as _exc:
            logging.getLogger(__name__).debug("suppressed: %s", _exc)
        titles.discard("")
        return titles

    exact: list[dict[str, Any]] = [t for t in topics if _topic_titles(t) & card_titles]
    if len(exact) == 1:
        return exact[0]
    if len(exact) > 1:
        return None

    # Chapter-number match: card "Unit Eight"/"Chapter 8" -> the unique
    # compatible-subject topic with that chapter number.
    import re as _re2

    card_nums = set()
    for raw in (card.get("chapter"), card.get("topic")):
        m = _re2.search(
            r"(?:unit|chapter|ch|lesson)\s*(\d+)", _title_key(raw) + " " + _norm_text(raw)
        )
        # _title_key strips the prefix; re-derive from folded raw text.
        folded = _norm_text(raw)
        for word, digit in {
            "eight": "8",
            "seven": "7",
            "six": "6",
            "five": "5",
            "four": "4",
            "three": "3",
            "two": "2",
            "one": "1",
            "nine": "9",
            "ten": "10",
        }.items():
            folded = _re2.sub(rf"\b{word}\b", digit, folded)
        m = _re2.search(r"(?:unit|chapter|ch|lesson)\s*(\d+)", folded)
        if m:
            card_nums.add(int(m.group(1)))
    if len(card_nums) == 1:
        num = next(iter(card_nums))
        by_num = []
        for topic in topics:
            tnum = topic.get("chapter_number")
            if tnum is None:
                m = _re2.search(r"-(\d+)$", str(topic.get("id") or ""))
                tnum = int(m.group(1)) if m else None
            if tnum is not None and int(tnum) == num:
                by_num.append(topic)
        if len(by_num) == 1:
            return by_num[0]

    # Unique best token overlap (e.g. card topic is a subtopic title).
    scored: list[tuple[int, dict[str, Any]]] = []
    card_tokens = set(" ".join(card_titles).split())
    for topic in topics:
        topic_tokens = set(" ".join(_topic_titles(topic)).split())
        score = len(card_tokens & topic_tokens)
        if score:
            scored.append((score, topic))
    if not scored:
        return None
    scored.sort(key=lambda item: -item[0])
    if len(scored) == 1 or scored[0][0] > scored[1][0]:
        return scored[0][1]
    return None


def nudge_topic(topic: dict[str, Any], action: str, today: date) -> dict[str, Any]:
    """Score nudge + Leitner box move from a self-reported mark.

    Audit 2026-12-26: Quick Revision ratings did not update Leitner
    boxes (know only advanced when already due; no due = no move).
    Leitner: know promotes one box (step 0-3 = Box 1-4, ladder
    7/16/30/45d), shaky demotes to Box 1 due in 7 days — same
    ladder the Revision Queue reads (revision_step/revision_due).
    """
    from core.planner.study_loop import clamp, next_revision_date

    t = dict(topic)
    score = float(cast(Any, t.get("score")) if t.get("score") is not None else 45.0)
    if action == "know":
        t["score"] = round(clamp(score + KNOW_SCORE_NUDGE), 1)
        step = min(3, int(t.get("revision_step") or 0) + 1)
        t["revision_step"] = step
        t["revision_due"] = next_revision_date(today, step).isoformat()
        if t.get("mark") == "shaky":
            t["mark"] = "improving"
    else:  # shaky: demote to Box 1, due in 7 days
        t["score"] = round(clamp(score + SHAKY_SCORE_NUDGE), 1)
        t["mark"] = "shaky"
        t["revision_step"] = 0
        t["revision_due"] = next_revision_date(today, 0).isoformat()
    t["leitner_box"] = int(t["revision_step"]) + 1
    t["last_card_action"] = action
    t["last_card_action_date"] = today.isoformat()
    return t


@router.post("/revision-cards/{card_id}/action", response_model=dict[str, Any])
async def revision_card_action(
    card_id: str,
    payload: CardActionIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    """Record know/shaky for one card; nudge the matched topic if any."""
    card = next((c for c in load_cards() if c.get("id") == card_id), None)
    if card is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={
                "code": "REVISION_CARD_NOT_FOUND",
                "message": "Revision card not found.",
            },
        )
    target_id = await resolve_student_id(current_user, db, payload.student_id)
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    if getattr(current_user, "is_demo", False):
        return {
            "ok": True,
            "card_id": card_id,
            "action": payload.action,
            "stored": False,
            "is_demo_sample": True,
            "topic_matched": False,
            "topic_id": None,
        }

    from core.planner.models import StudentStudySettings

    row = (
        await db.execute(
            select(StudentStudySettings).where(StudentStudySettings.student_id == target_id)
        )
    ).scalar_one_or_none()
    if row is None:
        row = StudentStudySettings(student_id=target_id)
        db.add(row)
        await db.flush()

    adjustments = dict(row.ai_adjustments or {})
    marks = dict(adjustments.get(MARKS_KEY) or {})
    previous = marks.get(card_id) or {}
    # Same card + same action + same day is a retry/double-tap: keep the
    # stored mark but do not nudge the topic score twice.
    repeat = previous.get("action") == payload.action and previous.get("date") == today.isoformat()
    marks[card_id] = {
        "action": payload.action,
        "date": today.isoformat(),
        "subject": card.get("subject"),
        "chapter": card.get("chapter"),
        "topic": card.get("topic"),
        "class_level": card.get("class_level"),
    }
    if len(marks) > MAX_MARKS:  # prune oldest marks, keep the newest
        for old_id in sorted(marks, key=lambda k: str(marks[k].get("date")))[:-MAX_MARKS]:
            del marks[old_id]
    adjustments[MARKS_KEY] = marks

    topic_id = None
    leitner_box = None
    revision_due = None
    state = adjustments.get(STUDY_LOOP_KEY)
    matched = match_study_topic(state, card)
    if matched is not None:
        topic_id = matched.get("id")
        # Box after this rating (repeat = already moved today).
        current = matched if repeat else nudge_topic(matched, payload.action, today)
        leitner_box = int(current.get("revision_step") or 0) + 1
        revision_due = current.get("revision_due")
    if not repeat:
        if matched is not None:
            state = {
                **cast(dict[str, Any], state),
                "topics": [
                    nudge_topic(t, payload.action, today) if t.get("id") == topic_id else t
                    for t in cast(dict[str, Any], state).get("topics") or []
                ],
            }
            adjustments[STUDY_LOOP_KEY] = state

    row.ai_adjustments = adjustments  # reassign: JSONB change tracked
    await db.commit()
    return {
        "ok": True,
        "card_id": card_id,
        "action": payload.action,
        "stored": True,
        "is_demo_sample": False,
        "topic_matched": topic_id is not None,
        "topic_id": topic_id,
        "leitner_box": leitner_box,
        "revision_due": revision_due,
    }
