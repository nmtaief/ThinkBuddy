"""Exact math exercise index (Class 6-10 + Higher Math).

Diagnosis (2026-12-23): "Class 8 math boi er chapter 1 er 3 no kore
deo" failed because graph OCR corrupts question numbers (Q3 -> "©",
Q4 -> "8", Q2 -> "QF"), so BM25/question_numbers never match a
"chapter 1 question 3" ask, and the deterministic math DB is only a
pilot. The exercise text IS in graph v6.

Fix: dataset core/chat/data/math_exercise_index.json.gz.b64 built by
scripts/build_math_exercise_index.py — অনুশীলনী sections parsed and
questions renumbered sequentially (OCR glyph markers accepted in
order). Lookup is exact chapter/exercise -> question number and the
hit is injected as the top textbook chunk so Buddy solves the real
question step by step with a citation.
"""

from __future__ import annotations

import base64
import gzip
import json
import logging
import re
import uuid
from pathlib import Path
from typing import Any, cast

logger = logging.getLogger(__name__)
_DATA = Path(__file__).resolve().parent / "data" / "math_exercise_index.json.gz.b64"
_CACHE: dict[str, Any] = {}
_B2A = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


def _asc(s: Any) -> str:
    return str(s).translate(_B2A)


def load_index() -> dict[str, Any]:
    try:
        from core.common.memory import idle_ttl, schedule_idle_unload

        schedule_idle_unload(
            "math-exercise-index",
            idle_ttl("MATH_EXERCISE_INDEX_IDLE_SECONDS", 900),
            lambda: _CACHE.pop("data", None),
        )
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)
    if "data" not in _CACHE:
        try:
            raw = gzip.decompress(base64.b64decode(_DATA.read_text(encoding="utf-8")))
            _CACHE["data"] = json.loads(raw)
        except Exception:
            logger.exception("math exercise index failed to load")
            _CACHE["data"] = {"meta": {}, "entries": []}
    return cast(dict[str, Any], _CACHE["data"])


def index_meta() -> dict[str, Any]:
    return cast(dict[str, Any], load_index().get("meta", {}))


def lookup_exercise(
    content: str,
    class_level: int | None = None,
    subject: str | None = None,
) -> dict[str, Any] | None:
    """Exact math exercise hit for a student ask, or None.

    Handles "chapter 1 er 3 no", "অনুশীলনী ৯.১ এর ৩ নং",
    "exercise 10.1 question 3", Higher Math when named.
    Chapter-only asks resolve to that chapter's first exercise
    (অনুশীলনী <chapter> or <chapter>.1) question number.
    """
    text = _asc((content or "").lower())
    if not re.search(r"math|গণিত|gonit|অনুশীলনী|onushiloni|exercise|উচ্চতর|higher", text):
        return None
    qm = re.search(
        r"(?:question|q|প্রশ্ন|proshno)\s*(\d+)|(\d+)\s*(?:no|নং|নম্বর|number)\b",
        text,
    )
    if not qm:
        return None
    qno = int(qm.group(1) or qm.group(2))
    exm = re.search(r"(?:অনুশীলনী|onushiloni|exercise|ex)\s*(\d+(?:\.\d+)?)", text)
    chm = re.search(
        r"(?:chapter|ch|অধ্যায়|oddhay)\s*(\d+)|(\d+)\s*(?:st|nd|rd|th|ম)?\s*(?:অধ্যায়|chapter)", text
    )
    exercise = exm.group(1) if exm else None
    chapter = (
        int(chm.group(1) or chm.group(2))
        if chm
        else (int(exercise.split(".")[0]) if exercise else None)
    )
    if chapter is None:
        return None
    cls = class_level
    cm = re.search(r"(?:class|শ্রেণি)\s*(\d+)", text)
    if cm:
        cls = int(cm.group(1))
    if cls in (9, 10):
        cls = 9  # 9-10 shared SSC books
    subj = (
        "higher_math"
        if re.search(r"higher|উচ্চতর|hsc", text) or subject == "higher_math" or (cls or 0) >= 11
        else "math"
    )
    entries = load_index().get("entries", [])
    cands = [
        e
        for e in entries
        if e.get("s") == subj
        and e.get("ch") == chapter
        and e.get("q") == qno
        and (cls is None or e.get("c") == cls)
    ]
    if exercise:
        exact = [e for e in cands if e.get("ex") == exercise]
        if exact:
            cands = exact
    else:
        # chapter ask: prefer অনুশীলনী <chapter>, then <chapter>.1
        for pref in (str(chapter), f"{chapter}.1"):
            exact = [e for e in cands if e.get("ex") == pref]
            if exact:
                cands = exact
                break
    if not cands:
        return None
    cands.sort(key=lambda e: -len(e.get("t") or ""))
    return cast(dict[str, Any] | None, cands[0])


def exercise_chunk(entry: dict[str, Any]) -> Any:
    """RetrievedChunk carrying the exact exercise question."""
    from core.chat.retriever import RetrievedChunk

    cls = entry.get("c")
    book = (
        f"উচ্চতর গণিত (HSC {cls}ম শ্রেণি, original practice)"
        if (cls or 0) >= 11
        else f"উচ্চতর গণিত ({cls}ম শ্রেণি)"
        if entry.get("s") == "higher_math"
        else f"গণিত ({cls}ম শ্রেণি)"
    )
    text = (
        f"অনুশীলনী {entry.get('ex')} — প্রশ্ন {entry.get('q')} "
        f"(অধ্যায় {entry.get('ch')} {entry.get('ct') or ''}):\n{entry.get('t')}"
    )
    return RetrievedChunk(
        chunk_id=uuid.uuid5(
            uuid.NAMESPACE_URL, f"math-ex-{entry.get('b')}-{entry.get('ex')}-{entry.get('q')}"
        ),
        book_id=uuid.uuid5(uuid.NAMESPACE_URL, f"math-book-{entry.get('b')}"),
        book_title=book,
        chapter_id=uuid.uuid5(uuid.NAMESPACE_URL, f"math-ch-{entry.get('b')}-{entry.get('ch')}"),
        chapter_title=f"অনুশীলনী {entry.get('ex')} প্রশ্ন {entry.get('q')}",
        chapter_number=entry.get("ch"),
        printed_page=int(entry.get("p") or 0),
        pdf_page_index=0,
        text=text,
        score=1.0,
        exact_match=True,
        subject=entry.get("s") or "math",
        class_level=cls,
        exercise_kind="onushiloni",
    )
