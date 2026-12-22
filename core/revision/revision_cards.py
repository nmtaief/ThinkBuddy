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
import uuid
from datetime import date, datetime
from pathlib import Path
from typing import Annotated, Any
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
    "maths": "math", "mathematics": "math", "higher-mathematics": "higher_math",
    "general-science": "science", "bangladesh-and-global-studies": "bgs",
    "information-and-communication-technology": "ict",
}


def load_cards() -> list[dict[str, Any]]:
    """Load and cache the card dataset; empty list if the file is missing."""
    path = Path(os.getenv("REVISION_CARDS_PATH") or _DEFAULT_PATH)
    cached = _CACHE.get("cards")
    if cached is not None and _CACHE.get("path") == str(path):
        return cached
    cards: list[dict[str, Any]] = []
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        rows = payload.get("cards") if isinstance(payload, dict) else payload
        for row in rows or []:
            if isinstance(row, dict) and row.get("id") and row.get("back_points"):
                cards.append(row)
    except Exception:
        logger.exception("revision cards dataset failed to load from %s", path)
    _CACHE["path"] = str(path)
    _CACHE["cards"] = cards
    return cards


def _norm_subject(subject: str | None) -> str | None:
    if not subject:
        return None
    slug = "-".join(subject.strip().lower().replace("_", "-").split())
    return _SUBJECT_ALIASES.get(slug, slug.replace("-", "_"))


def _filter(cards: list[dict[str, Any]], class_level: int | None,
            subject: str | None, chapter: str | None,
            query: str | None) -> list[dict[str, Any]]:
    slug = _norm_subject(subject)
    chapter_norm = " ".join(chapter.lower().split()) if chapter else None
    query_norm = " ".join(query.lower().split()) if query else None
    out = []
    for card in cards:
        if class_level is not None and card.get("class_level") != class_level:
            continue
        if slug and card.get("subject") != slug:
            continue
        if chapter_norm and chapter_norm not in str(card.get("chapter", "")).lower():
            continue
        if query_norm:
            haystack = " ".join(str(card.get(k, "")) for k in
                                ("chapter", "topic", "front")).lower()
            if query_norm not in haystack:
                continue
        out.append(card)
    return out


def daily_cards(student_id: uuid.UUID, class_level: int | None,
                subject: str | None, limit: int,
                on: date | None = None) -> list[dict[str, Any]]:
    """Deterministic per-student daily set: same student+date, same cards.

    Rotation is a stable hash order seeded by student id + Asia/Dhaka date,
    so no state, no randomness and no AI tokens are involved. Subject
    round-robin keeps the set mixed instead of one-subject heavy.
    """
    day = on or datetime.now(ZoneInfo("Asia/Dhaka")).date()
    pool = _filter(load_cards(), class_level, subject, None, None)
    if not pool and class_level is not None:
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


@router.get("/revision-cards/meta", response_model=dict[str, Any])
async def revision_cards_meta(
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    """Dataset coverage: totals by class and subject (for filter UI)."""
    cards = load_cards()
    by_class = collections.Counter(c.get("class_level") for c in cards)
    by_subject = collections.Counter(c.get("subject") for c in cards)
    return {
        "total": len(cards),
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
    class_level: int | None = Query(None, ge=6, le=10),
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
    effective_class = class_level or current_user.class_level
    if effective_class is None and is_demo_sample:
        effective_class = 9
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    items = daily_cards(target_id, effective_class, subject, limit, today)
    return {
        "date": today.isoformat(),
        "student_id": str(target_id),
        "class_level": effective_class,
        "is_demo_sample": is_demo_sample,
        "total": len(items),
        "items": items,
    }


@router.get("/revision-cards", response_model=dict[str, Any])
async def list_revision_cards(
    current_user: Annotated[User, Depends(get_current_user)],
    class_level: int | None = Query(None, ge=6, le=10),
    subject: str | None = None,
    chapter: str | None = None,
    q: str | None = None,
    limit: int = Query(20, ge=1, le=100),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    """Browse/filter cards. An unmappable subject honestly returns empty."""
    cards = _filter(load_cards(), class_level, subject, chapter, q)
    return {"total": len(cards), "items": cards[offset:offset + limit],
            "limit": limit, "offset": offset}


@router.get("/revision-cards/{card_id}", response_model=dict[str, Any])
async def get_revision_card(
    card_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    for card in load_cards():
        if card.get("id") == card_id:
            return card
    raise HTTPException(
        status_code=status.HTTP_404_NOT_FOUND,
        detail={"code": "REVISION_CARD_NOT_FOUND",
                "message": "Revision card not found."},
    )
