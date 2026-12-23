"""HSC (Class 11-12) + university admission, legal public-source way.

Original ThinkBuddy notes/cards/questions grounded in syllabus topics
(NCTB curriculum chapter names + official admission circulars:
BMDC/DGME medical, GST, DU, BUET/CKRUET). Facts and formulas are
public knowledge; all wording, examples and questions are ours.
No private HSC author book text/examples/exercises and no guide
(Udvash/ACS/etc.) questions or solutions are copied; old admission
questions were used only as topic/pattern reference for original
variants.

Dataset v2 is sharded by subject under data/shards/ (manifest +
15 subject shards, ~3.3 MB total). Only the requested subject
shard is decoded, cached, and idle-unloaded (HSC_IDLE_SECONDS,
default 900), so steady-state RAM is one shard (<=~390 KB JSON)
instead of the whole corpus. Class 13 = Admission in selectors.
"""

from __future__ import annotations

import json
import logging
from functools import partial
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status

from core.auth.dependencies import get_current_user
from core.auth.models import User

logger = logging.getLogger(__name__)
router = APIRouter(tags=["HSC Admission"])
_DIR = Path(__file__).resolve().parent / "data" / "shards"
_CACHE: dict[str, Any] = {}
_ALIASES = {
    "higher-math": "higher_math",
    "math": "higher_math",
    "business-organisation": "business_org",
    "business-organization": "business_org",
    "general-knowledge": "gk",
    "general_knowledge": "gk",
    "information-and-communication-technology": "ict",
    "analytical": "aptitude",
    "analytical_ability": "aptitude",
    "general_math": "higher_math",
}


def _norm_subject(subject: Any) -> Any:
    if not subject:
        return None
    slug = subject.strip().lower().replace(" ", "_")
    return _ALIASES.get(slug, _ALIASES.get(slug.replace("_", "-"), slug))


def _schedule_unload(key: Any) -> Any:
    try:
        from core.common.memory import idle_ttl, schedule_idle_unload

        schedule_idle_unload(
            f"hsc-{key}", idle_ttl("HSC_IDLE_SECONDS", 900), partial(_CACHE.pop, key, None)
        )
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)


def load_manifest() -> Any:
    _schedule_unload("manifest")
    if "manifest" not in _CACHE:
        try:
            _CACHE["manifest"] = json.loads((_DIR / "manifest.json").read_text(encoding="utf-8"))
        except Exception:
            logger.exception("hsc manifest failed to load")
            _CACHE["manifest"] = {"papers": {}, "tracks": [], "shards": {}, "counts": {}}
    return _CACHE["manifest"]


def load_shard(subject: Any) -> Any:
    slug = _norm_subject(subject) or ""
    _schedule_unload(slug)
    if slug not in _CACHE:
        try:
            _CACHE[slug] = json.loads((_DIR / f"{slug}.json").read_text(encoding="utf-8"))
        except Exception:
            logger.exception("hsc shard %s failed to load", slug)
            _CACHE[slug] = {"notes": [], "cards": [], "questions": [], "headings": []}
    return _CACHE[slug]


def load_nctb_books() -> Any:
    """Official NCTB HSC compulsory-book index (Sahityapath, Sahapath,
    English for Today, ICT). One small lazy shard (~57 KB): chapter/unit
    map + original ThinkBuddy summaries/examples/questions. No NCTB
    book text and no private-publisher content is stored."""
    _schedule_unload("nctb_books")
    if "nctb_books" not in _CACHE:
        try:
            _CACHE["nctb_books"] = json.loads(
                (_DIR / "nctb_books.json").read_text(encoding="utf-8")
            )
        except Exception:
            logger.exception("hsc nctb_books failed to load")
            _CACHE["nctb_books"] = {"entries": [], "counts": {}}
    return _CACHE["nctb_books"]


_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


def search_nctb_books(query: Any, subject: Any = None, limit: Any = 3) -> Any:
    """Rank NCTB book chapters for a Buddy query. Chapter/unit number
    (English or Bangla digits) + subject is a strong signal, e.g.
    'HSC ICT chapter 3' or 'English for Today unit 5'."""
    import re as _re

    q = (query or "").lower().translate(_BN_DIGITS)
    slug = _norm_subject(subject)
    num = None
    m = _re.search(r"(?:chapter|unit|অধ্যায়|চ্যাপ্টার|ইউনিট)\s*[-:]?\s*(\d{1,2})", q)
    if m:
        num = int(m.group(1))
    toks = [t for t in _re.findall(r"[0-9a-z\u0980-\u09ff]+", q) if len(t) >= 3]
    scored = []
    for e in load_nctb_books().get("entries", []):
        if slug in ("bangla", "english", "ict") and e.get("subject") != slug:
            continue
        hay = " ".join(
            [
                e.get("chapter", ""),
                e.get("chapter_en", ""),
                e.get("book", ""),
                e.get("book_en", ""),
                " ".join(e.get("keywords", [])),
            ]
        ).lower()
        score = sum(4 for t in toks if t in hay)
        base = e.get("chapter", "").split("(")[0].strip().lower()
        base_en = e.get("chapter_en", "").split("(")[0].strip().lower()
        if (base and base in q) or (base_en and base_en in q):
            score += 12
        if num is not None and e.get("chapter_no") == num:
            score += 10 if slug else 4
        if score >= 4:
            scored.append((score, e))
    scored.sort(key=lambda x: -x[0])
    return [e for _, e in scored[:limit]]


def _subjects(subject: Any) -> Any:
    slug = _norm_subject(subject)
    if slug:
        return [slug] if slug in load_manifest().get("shards", {}) else []
    return sorted(load_manifest().get("shards", {}))


def load_hsc() -> Any:
    """Whole dataset (tests/admin only; loads every shard)."""
    man = load_manifest()
    out = {**man, "notes": [], "cards": [], "questions": [], "headings": []}
    for slug in _subjects(None):
        shard = load_shard(slug)
        for key in ("notes", "cards", "questions", "headings"):
            out[key].extend(shard.get(key, []))
    return out


def hsc_notes(class_level: Any = None, subject: Any = None, q: Any = None) -> Any:
    out: list[Any] = []
    for slug in _subjects(subject):
        for n in load_shard(slug).get("notes", []):
            if class_level is not None and n.get("class_level") != class_level:
                continue
            if q and q.lower() not in (n.get("title", "") + n.get("chapter", "")).lower():
                continue
            out.append(n)
    return out


def _by_id(kind: Any, row_id: Any) -> Any:
    parts = row_id.split("-")
    subjects = (
        [parts[2]]
        if len(parts) > 2 and parts[2] in load_manifest().get("shards", {})
        else _subjects(None)
    )
    for slug in subjects:
        for row in load_shard(slug).get(kind, []):
            if row.get("id") == row_id:
                return row
    return None


def hsc_note_by_id(note_id: Any) -> Any:
    return _by_id("notes", note_id)


def hsc_card_by_id(card_id: Any) -> Any:
    return _by_id("cards", card_id)


def hsc_cards(class_level: Any = None, subject: Any = None) -> Any:
    out: list[Any] = []
    for slug in _subjects(subject):
        out.extend(
            c
            for c in load_shard(slug).get("cards", [])
            if class_level is None or c.get("class_level") == class_level
        )
    return out


def hsc_questions(
    class_level: Any = None,
    subject: Any = None,
    chapter: Any = None,
    limit: Any = 20,
    format: Any = None,
    target: Any = None,
    board: Any = None,
) -> Any:
    items, _counts = hsc_questions_scoped(
        class_level, subject, chapter, limit, format=format, target=target, board=board
    )
    return items


def hsc_questions_scoped(
    class_level: Any = None,
    subject: Any = None,
    chapter: Any = None,
    limit: Any = 20,
    format: Any = None,
    target: Any = None,
    board: Any = None,
) -> Any:
    """(items, scope_counts). Exact chapter first; any subject-level
    padding is counted separately so callers label it mixed instead of
    silently diluting the chapter. Homework has no HSC format: honest
    empty, never creative_part relabelled as homework."""
    want = None
    if format:
        want = {
            "short": "short_answer",
            "short_answer": "short_answer",
            "mcq": "mcq",
            "creative_part": "creative_part",
            "cq": "creative_part",
            "creative": "creative_part",
            "broad": "creative_part",
        }.get(format.lower())
        if want is None:
            return [], {}
    pool = []
    for slug in _subjects(subject):
        for row in load_shard(slug).get("questions", []):
            if class_level is not None and row.get("class_level") != class_level:
                continue
            if want and row.get("format") != want:
                continue
            if target and target not in (row.get("targets") or []):
                continue
            if board and not row.get("board"):
                continue
            pool.append(row)
    if not chapter:
        items = pool[:limit]
        return items, {"hsc-original": len(items)} if items else {}
    ch = chapter.lower().strip()
    exact = [r for r in pool if ch in str(r.get("chapter", "")).lower()]
    topic = [r for r in pool if r not in exact and ch in str(r.get("topic", "")).lower()]
    rest = [r for r in pool if r not in exact and r not in topic]
    items, counts = [], {}
    for name, rows in (
        ("exact-chapter+class", exact),
        ("chapter-topic+class", topic),
        ("subject+class", rest),
    ):
        take = rows[: max(0, limit - len(items))]
        if take:
            counts[name] = len(take)
            items.extend(take)
        if len(items) >= limit:
            break
    return items, counts


def _hsc_relevant(query: Any, class_level: Any = None) -> Any:
    """HSC context must never leak into a Class 6-10 answer (audit:
    Class 8 Coulomb answer ended with an HSC Class 12 footer). Only
    Class 11/12/13 students, or an explicit HSC/admission mention."""
    if class_level is not None and class_level >= 11:
        return True
    q = (query or "").lower()
    import re as _re

    return bool(
        _re.search(
            r"\bhsc\b|এইচএসসি|admission|ভর্তি|class\s*(11|12)\b|"
            r"(11|12)\s*(?:class|শ্রেণি)",
            q,
        )
    )


def hsc_heading_hint(query: Any, class_level: Any = None) -> Any:
    if not _hsc_relevant(query, class_level):
        return ""
    # Headings index lives in the manifest (~90 KB) so Buddy hint never
    # decodes subject shards.
    nctb = search_nctb_books(query, limit=1)
    if nctb:
        e = nctb[0]
        return (
            f"{e.get('citation')} (official NCTB HSC book; original "
            f"ThinkBuddy explanation available, no page number)"
        )
    q = (query or "").lower()
    best = None
    for h in load_manifest().get("headings", []):
        head = h.get("h", "").lower()
        if head and head in q:
            best = h
            break
        if best is None and any(w in q for w in head.split() if len(w) > 4):
            best = h
    if best is None:
        return ""
    level = "Admission" if best.get("c") == 13 else f"HSC Class {best.get('c')}"
    return (
        f"{level} {best.get('s')} chapter '{best.get('ct')}', "
        f"topic '{best.get('h')}' (original ThinkBuddy note available)"
    )


_STOP = {
    "what",
    "is",
    "the",
    "explain",
    "hsc",
    "admission",
    "class",
    "please",
    "formula",
    "define",
    "types",
    "of",
    "and",
    "in",
    "to",
    "a",
    "an",
    "ki",
    "er",
    "ta",
    "bolo",
    "dao",
    "bujhiye",
    "chapter",
    "book",
    "page",
    "boi",
    "pristha",
}


def _qtokens(query: Any) -> Any:
    import re as _re

    return [
        t
        for t in _re.findall(r"[0-9a-z\u0980-\u09ff]+", (query or "").lower())
        if t not in _STOP and len(t) >= 3
    ]


def hsc_context(query: Any, class_level: Any = None, subject: Any = None, limit: Any = 3) -> Any:
    """Public-source context for Buddy HSC/admission answers.

    User direction 2026-12-23: HSC private-author books cannot be
    quoted directly, so Buddy explains from its own knowledge fed
    with our original syllabus/topic/note context: matched headings
    (manifest), note excerpts (only the matched subject shard is
    decoded), syllabus chapter names, and admission track marks
    from official circulars. Returns "" when nothing matches.
    """
    if not _hsc_relevant(query, class_level):
        return ""
    man = load_manifest()
    toks = _qtokens(query)
    if not toks and not subject:
        return ""
    parts = []
    # Official NCTB compulsory books first: real book+chapter citation
    # with our original summary/example/practice as grounding.
    for e in search_nctb_books(query, subject=subject, limit=2):
        parts.append(
            f"Official NCTB HSC book match — cite exactly as: {e.get('citation')}. "
            f"Original ThinkBuddy summary (own words, do not present as a book quote, "
            f"never invent a page number): {e.get('summary')} "
            f"Key points: {'; '.join(e.get('key_points', []))}. "
            f"Example: {e.get('example')} "
            f"Practice: {e.get('practice_q')} Answer: {e.get('practice_a')}"
        )
    scored = []
    for h in man.get("headings", []):
        head = h.get("h", "").lower()
        chap = h.get("ct", "").lower()
        score = sum(6 for t in toks if t in head) + sum(3 for t in toks if t in chap)
        if subject and h.get("s") == _norm_subject(subject):
            score += 2
        if class_level and h.get("c") == class_level:
            score += 1
        if score > 2:
            scored.append((score, h))
    scored.sort(key=lambda x: -x[0])
    top = [h for _, h in scored[:limit]]
    if top:
        parts.append(
            "Matched HSC syllabus topics: "
            + "; ".join(
                f"{'Admission' if h.get('c') == 13 else 'HSC ' + str(h.get('c'))} {h.get('s')} "
                f"chapter '{h.get('ct')}' topic '{h.get('h')}'"
                for h in top
            )
        )
        # Note excerpts from the single best subject shard only.
        slug = top[0].get("s")
        titles = {h.get("h", "").lower() for h in top if h.get("s") == slug}
        excerpts = []
        for n in load_shard(slug).get("notes", []):
            if n.get("title", "").lower() in titles:
                md = n.get("markdown", "")
                excerpts.append(md[:900])
            if len(excerpts) >= 2:
                break
        if excerpts:
            parts.append(
                "Original ThinkBuddy note excerpts (public facts/formulas, "
                "our wording; use as grounding, do not quote as a book):\n"
                + "\n---\n".join(excerpts)
            )
    # Syllabus chapter names for the subject (topic map, not book text).
    slug = _norm_subject(subject) or (top[0].get("s") if top else None)
    if slug:
        chapters = []
        for group in man.get("papers", {}).values():
            for paper, chs in group.items():
                if paper.startswith(slug):
                    chapters.extend(chs)
        if chapters:
            parts.append(f"HSC syllabus chapters for {slug}: " + ", ".join(chapters[:24]))
    books = [b["name"] for b in man.get("nctb_books", []) if b.get("subject") == slug]
    if books:
        parts.append(
            "Official NCTB HSC compulsory book(s) for this subject: "
            + "; ".join(books)
            + " (chapter/topic data only; explain in own words, do not quote book text)"
        )
    if class_level == 13 or "admission" in (query or "").lower():
        ql = (query or "").lower()
        chosen = [
            t
            for t in man.get("tracks", [])
            if t.get("id") in ql
            or any(w in ql for w in t.get("name", "").lower().split() if len(w) > 3)
        ] or man.get("tracks", [])[:6]
        tracks = "; ".join(
            f"{t.get('name')}: {t.get('marks')} total {t.get('total', '')} "
            f"negative {t.get('negative', '')} ({t.get('source', '')})"
            for t in chosen
        )
        if tracks:
            parts.append("Admission pattern (official circulars, verify yearly): " + tracks)
    return "\n".join(parts)[:5000]


@router.get("/hsc/meta", response_model=dict[str, Any])
async def hsc_meta(current_user: Annotated[User, Depends(get_current_user)]) -> Any:
    man = load_manifest()
    chapters = sum(len(v) for g in man.get("papers", {}).values() for v in g.values())
    counts = dict(man.get("counts", {}))
    counts["chapters"] = chapters
    counts["nctb_book_entries"] = load_nctb_books().get("counts", {})
    return {
        "classes": [11, 12, 13],
        "class_labels": {"11": "Class 11 (HSC)", "12": "Class 12 (HSC)", "13": "Admission"},
        "papers": man.get("papers", {}),
        "tracks": man.get("tracks", []),
        "counts": counts,
        "shards": man.get("shards", {}),
        "nctb_books": man.get("nctb_books", []),
        "universities": man.get("universities", []),
        "board_pattern": man.get("board_pattern"),
        "rights_note": man.get("rights_note"),
        "provenance": man.get("provenance"),
        "sources": man.get("sources", []),
    }


@router.get("/hsc/notes", response_model=dict[str, Any])
async def list_hsc_notes(
    current_user: Annotated[User, Depends(get_current_user)],
    class_level: int | None = Query(None, ge=11, le=13),
    subject: str | None = None,
    q: str | None = Query(None, max_length=200),
    limit: int = Query(20, ge=1, le=50),
    offset: int = Query(0, ge=0),
) -> Any:
    rows = hsc_notes(class_level, subject, q)
    items = [{k: v for k, v in n.items() if k != "markdown"} for n in rows[offset : offset + limit]]
    return {
        "total": len(rows),
        "items": items,
        "limit": limit,
        "offset": offset,
        "class_level": class_level,
    }


@router.get("/hsc/notes/{note_id}", response_model=dict[str, Any])
async def get_hsc_note(
    note_id: str, current_user: Annotated[User, Depends(get_current_user)]
) -> Any:
    note = hsc_note_by_id(note_id)
    if note is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "HSC_NOTE_NOT_FOUND", "message": "HSC note not found."},
        )
    return note


@router.get("/hsc/questions", response_model=dict[str, Any])
async def list_hsc_questions(
    current_user: Annotated[User, Depends(get_current_user)],
    class_level: int | None = Query(None, ge=11, le=13),
    subject: str | None = None,
    chapter: str | None = None,
    format: str | None = None,
    target: str | None = None,
    board: bool | None = None,
    limit: int = Query(20, ge=1, le=50),
) -> Any:
    items = hsc_questions(class_level, subject, chapter, limit, format, target=target, board=board)
    return {"total": len(items), "items": items, "matched_scope": "hsc-original"}


@router.get("/hsc/nctb-books", response_model=dict[str, Any])
async def list_nctb_books(
    current_user: Annotated[User, Depends(get_current_user)],
    subject: str | None = None,
    q: str | None = Query(None, max_length=200),
    limit: int = Query(36, ge=1, le=50),
) -> Any:
    """Official NCTB HSC compulsory books index: chapter/unit map with
    original ThinkBuddy summaries. No book text is served."""
    data = load_nctb_books()
    if q:
        items = search_nctb_books(q, subject=subject, limit=limit)
    else:
        slug = _norm_subject(subject)
        items = [e for e in data.get("entries", []) if not slug or e.get("subject") == slug][:limit]
    return {
        "total": len(items),
        "items": items,
        "counts": data.get("counts", {}),
        "provenance": data.get("provenance"),
        "rights_note": data.get("rights_note"),
    }
