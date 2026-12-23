"""HSC (Class 11-12) + university admission phase 1, legal way.

Original ThinkBuddy notes/cards/questions grounded in syllabus topics
(NCTB curriculum chapter names + official admission circulars).
No private HSC author book text and no guide (Udvash/ACS/etc.)
questions or solutions are copied; old admission questions were used
only as topic/pattern reference for original variants. Facts and
formulas are public knowledge; wording is ours.

Dataset: core/hsc/data/hsc_admission.json (~120 KB), lazy-loaded on
first HSC request and idle-unloaded, so the Class 6-10 graph/RAM
budget is untouched. Class 13 = Admission in selectors.
"""

from __future__ import annotations

import json
import logging
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from core.auth.dependencies import get_current_user
from core.auth.models import User

logger = logging.getLogger(__name__)
router = APIRouter(tags=["HSC Admission"])
_DATA = Path(__file__).resolve().parent / "data" / "hsc_admission.json"
_CACHE: dict[str, Any] = {}


def load_hsc() -> dict[str, Any]:
    try:
        from core.common.memory import idle_ttl, schedule_idle_unload

        schedule_idle_unload(
            "hsc-admission", idle_ttl("HSC_IDLE_SECONDS", 900),
            lambda: _CACHE.pop("data", None))
    except Exception:
        pass
    if "data" not in _CACHE:
        try:
            _CACHE["data"] = json.loads(_DATA.read_text(encoding="utf-8"))
        except Exception:
            logger.exception("hsc dataset failed to load")
            _CACHE["data"] = {"papers": {}, "tracks": [], "notes": [],
                              "cards": [], "questions": [], "headings": []}
    return _CACHE["data"]


def hsc_notes(class_level: int | None = None, subject: str | None = None,
              q: str | None = None) -> list[dict[str, Any]]:
    rows = load_hsc().get("notes", [])
    out = []
    for n in rows:
        if class_level is not None and n.get("class_level") != class_level:
            continue
        if subject and n.get("subject") != subject:
            continue
        if q and q.lower() not in (
                n.get("title", "") + n.get("chapter", "")).lower():
            continue
        out.append(n)
    return out


def hsc_cards(class_level: int | None = None) -> list[dict[str, Any]]:
    return [c for c in load_hsc().get("cards", [])
            if class_level is None or c.get("class_level") == class_level]


def hsc_questions(class_level: int | None = None,
                  subject: str | None = None,
                  chapter: str | None = None,
                  limit: int = 20) -> list[dict[str, Any]]:
    out = []
    for row in load_hsc().get("questions", []):
        if class_level is not None and row.get("class_level") != class_level:
            continue
        if subject and row.get("subject") != subject:
            continue
        if chapter and chapter.lower() not in (
                row.get("chapter", "") + row.get("topic", "")).lower():
            continue
        out.append(row)
    return out[:limit]


def hsc_heading_hint(query: str, class_level: int | None = None) -> str:
    """Topic-index hint for Buddy concept answers (HSC/admission)."""
    q = (query or "").lower()
    hits = [h for h in load_hsc().get("headings", [])
            if h.get("h", "").lower() in q
            or any(w in q for w in h.get("h", "").lower().split()
                   if len(w) > 4)]
    if not hits:
        return ""
    h = hits[0]
    level = "Admission" if h.get("c") == 13 else f"HSC Class {h.get('c')}"
    return (f"{level} {h.get('s')} chapter '{h.get('ct')}', "
            f"topic '{h.get('h')}' (original ThinkBuddy note available)")


@router.get("/hsc/meta", response_model=dict[str, Any])
async def hsc_meta(
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    data = load_hsc()
    chapters = sum(len(v) for g in data.get("papers", {}).values()
                   for v in g.values())
    return {
        "classes": [11, 12, 13],
        "class_labels": {"11": "Class 11 (HSC)", "12": "Class 12 (HSC)",
                         "13": "Admission"},
        "papers": data.get("papers", {}),
        "tracks": data.get("tracks", []),
        "counts": {"chapters": chapters,
                   "notes": len(data.get("notes", [])),
                   "cards": len(data.get("cards", [])),
                   "questions": len(data.get("questions", []))},
        "provenance": data.get("provenance"),
        "sources": data.get("sources", []),
    }


@router.get("/hsc/notes", response_model=dict[str, Any])
async def list_hsc_notes(
    current_user: Annotated[User, Depends(get_current_user)],
    class_level: int | None = Query(None, ge=11, le=13),
    subject: str | None = None,
    q: str | None = Query(None, max_length=200),
    limit: int = Query(20, ge=1, le=50),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    rows = hsc_notes(class_level, subject, q)
    items = [{k: v for k, v in n.items() if k != "markdown"}
             for n in rows[offset:offset + limit]]
    return {"total": len(rows), "items": items, "limit": limit,
            "offset": offset, "class_level": class_level}


@router.get("/hsc/notes/{note_id}", response_model=dict[str, Any])
async def get_hsc_note(
    note_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    for n in load_hsc().get("notes", []):
        if n.get("id") == note_id:
            return n
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND,
                        detail={"code": "HSC_NOTE_NOT_FOUND",
                                "message": "HSC note not found."})


@router.get("/hsc/questions", response_model=dict[str, Any])
async def list_hsc_questions(
    current_user: Annotated[User, Depends(get_current_user)],
    class_level: int | None = Query(None, ge=11, le=13),
    subject: str | None = None,
    chapter: str | None = None,
    limit: int = Query(20, ge=1, le=50),
) -> dict[str, Any]:
    items = hsc_questions(class_level, subject, chapter, limit)
    return {"total": len(items), "items": items,
            "matched_scope": "hsc-original"}
