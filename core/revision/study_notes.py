"""Real study notes API: extractive textbook notes, 0 AI tokens to read.

Dataset: core/revision/data/study_notes_manifest.json (summaries index +
filter structure, no markdown) and per-class gzip shards
study_notes_c{6,7,8,9}.json.gz.b64, generated offline by
scripts/generate_study_notes.py from the graph v6 export (6,792 notes;
class 9 books are the shared 9-10 SSC books, so class 10 reads the
class 9 shard). Shards are base64-wrapped gzip because this repo is
pushed through a UTF-8-only snapshot tool; the payload is still gzip
JSON. The manifest is loaded once per process; a class shard is
decoded lazily on first detail/excerpt request and kept in a tiny LRU
(default 1 shard, STUDY_NOTES_SHARD_CACHE, max 2) so the 26 MB dataset
never sits in RAM whole and is never bundled into the frontend.

DeepSeek polish is on-demand only (POST /study-notes/{id}/polish):
shared cache (Redis, in-process fallback) keyed by note id + dataset
version + language + model, hard output cap
(NOTES_POLISH_MAX_TOKENS, default 600, ceiling 800), 5 uncached
polishes per student per day, demo account cached-only, and a
deterministic fallback to the original note on any failure. Nothing
is batch-polished.
"""

from __future__ import annotations

import base64
import collections
import gzip
import hashlib
import json
import logging
import os
import threading
import uuid
from datetime import datetime
from pathlib import Path
from typing import Annotated, Any, Literal, cast
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, Request, status
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool
from starlette.responses import Response

from core.auth.dependencies import get_current_user
from core.auth.models import User
from core.common.database import get_db_session
from core.revision.access import resolve_student_id
from core.revision.revision_cards import _norm_subject

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Study Notes"])

_DATA_DIR = Path(__file__).resolve().parent / "data"
_MANIFEST_CACHE: dict[str, Any] = {}
_SHARD_CACHE: collections.OrderedDict[int, dict[str, dict[str, Any]]] = collections.OrderedDict()
_SHARD_LOCK = threading.Lock()
_POLISH_MEM_CACHE: collections.OrderedDict[str, dict[str, Any]] = collections.OrderedDict()
_POLISH_MEM_MAX = 128
# Serialized /study-notes/meta bodies keyed by (class, demo, group,
# allowed-subject filter, personalized, dataset version). The payload is
# ~170KB and was re-serialized and re-downloaded on every Revision open.
_META_CACHE: dict[tuple[Any, ...], tuple[bytes, str]] = {}
META_CACHE_CONTROL = "private, max-age=300, stale-while-revalidate=600"
POLISH_KEY = "notes_polish_v1"
POLISH_DAILY_LIMIT = 5
POLISH_CACHE_TTL = 90 * 24 * 3600
# Same DeepSeek estimate rates as core.planner.nightly.
COST_IN_PER_1M_USD = 0.15
COST_OUT_PER_1M_USD = 0.60
BDT_PER_USD = 122.0


def _data_dir() -> Path:
    return Path(os.getenv("STUDY_NOTES_DATA_DIR") or _DATA_DIR)


def shard_class(class_level: int | None) -> int | None:
    """Class 10 shares the 9-10 SSC books: it reads the class 9 shard."""
    if class_level is None:
        return None
    return 9 if 9 <= class_level <= 10 else class_level


def load_manifest() -> dict[str, Any]:
    """Load and cache the manifest; empty structure if it is missing."""
    path = Path(os.getenv("STUDY_NOTES_MANIFEST_PATH") or _data_dir() / "study_notes_manifest.json")
    if _MANIFEST_CACHE.get("path") == str(path) and "manifest" in _MANIFEST_CACHE:
        _schedule_notes_unload()
        return cast(dict[str, Any], _MANIFEST_CACHE["manifest"])
    manifest: dict[str, Any] = {
        "version": 1,
        "note_count": 0,
        "summaries": [],
        "structure": {},
        "by_class": {},
        "shards": {},
    }
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        if isinstance(payload, dict) and isinstance(payload.get("summaries"), list):
            manifest = payload
    except Exception:
        logger.exception("study notes manifest failed to load from %s", path)
    manifest["_by_id"] = {
        s["id"]: s for s in manifest.get("summaries") or [] if isinstance(s, dict) and s.get("id")
    }
    _MANIFEST_CACHE["path"] = str(path)
    _MANIFEST_CACHE["manifest"] = manifest
    _schedule_notes_unload()
    return manifest


def _schedule_notes_unload() -> None:
    try:
        from core.common.memory import idle_ttl, schedule_idle_unload

        def _unload() -> None:
            with _SHARD_LOCK:
                _SHARD_CACHE.clear()
            _MANIFEST_CACHE.pop("manifest", None)
            _META_CACHE.clear()

        schedule_idle_unload("study-notes", idle_ttl("STUDY_NOTES_IDLE_SECONDS", 900), _unload)
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)


def summaries() -> list[dict[str, Any]]:
    return load_manifest().get("summaries") or []


def _shard_capacity() -> int:
    try:
        return max(1, min(2, int(os.getenv("STUDY_NOTES_SHARD_CACHE", "1"))))
    except ValueError:
        return 1


def load_shard(class_level: int) -> dict[str, dict[str, Any]]:
    """Decode one class shard (id -> full note), LRU-capped for RAM."""
    cls = shard_class(class_level)
    if cls is None:
        return {}
    with _SHARD_LOCK:
        cached = _SHARD_CACHE.get(cls)
        if cached is not None:
            _SHARD_CACHE.move_to_end(cls)
            return cached
    notes: dict[str, dict[str, Any]] = {}
    manifest = load_manifest()
    shard = (manifest.get("shards") or {}).get(str(cls)) or {}
    filename = shard.get("file") or f"study_notes_c{cls}.json.gz.b64"
    path = _data_dir() / filename
    try:
        if filename.endswith(".b64"):
            raw = gzip.decompress(base64.b64decode(path.read_bytes()))
        elif filename.endswith(".gz"):
            raw = gzip.decompress(path.read_bytes())
        else:
            raw = path.read_bytes()
        payload = json.loads(raw.decode("utf-8"))
        rows = payload.get("notes") if isinstance(payload, dict) else payload
        for row in rows or []:
            if isinstance(row, dict) and row.get("id"):
                notes[row["id"]] = row
    except Exception:
        logger.exception("study notes shard failed to load from %s", path)
    with _SHARD_LOCK:
        _SHARD_CACHE[cls] = notes
        _SHARD_CACHE.move_to_end(cls)
        while len(_SHARD_CACHE) > _shard_capacity():
            _SHARD_CACHE.popitem(last=False)
    return notes


_FRONT_MATTER_RE = __import__("re").compile(
    r"(copyright|all rights reserved|printed by|published by|preface|"
    r"contents|table of contents|title page|"
    r"প্রকাশক|মুদ্রণ|সংস্করণ\s*(রচনা|ও সম্পাদনা)|রচনা ও সম্পাদনা|"
    r"সূচিপত্র|সূচীপত্র|প্রচ্ছদ|মুখবন্ধ|কৃতজ্ঞতা স্বীকার|"
    r"জাতীয় শিক্ষাক্রম ও পাঠ্যপুস্তক বোর্ড)",
    __import__("re").I,
)
# Parts that are not teachable note content: chapter-opening intro,
# exercise/question pages, objectives/word-meanings. A session/daily
# note that picks one of these reads as front-matter/generic filler.
_INTRO_PARTS = {"ভূমিকা", "introduction", "intro", "chapter opening", "opening"}
_EXERCISE_PART_RE = __import__("re").compile(
    r"(সৃজনশীল প্রশ্ন|বহুনির্বাচনি প্রশ্ন|অনুশীলনী|অনুশীলন|মূল্যায়ন|"
    r"নমুনা প্রশ্ন|একক কাজ|দলগত কাজ|পাঠের উদ্দেশ্য|শব্দার্থ|"
    r"exercise|creative question|mcq|evaluation|activity)",
    __import__("re").I,
)
_KNOWN_ACRONYMS = {
    "NCTB",
    "DNA",
    "RNA",
    "SSC",
    "HSC",
    "MCQ",
    "ICT",
    "ATP",
    "PH",
    "CO2",
    "H2O",
    "UNESCO",
    "WHO",
    "GDP",
    "CPU",
    "RAM",
    "USB",
}


def note_quality_penalty(summary: dict[str, Any]) -> int:
    """How much a summary should lose to a real content note.

    Session 1 / Today's Note used to take the first manifest match,
    which is usually the chapter's ভূমিকা (front/intro) or a thin
    generic part. Penalise those so the best teachable part of the
    same chapter wins; a chapter with only intro notes still matches.
    """
    part = _norm(summary.get("part"))
    title = _norm(summary.get("title"))
    penalty = 0
    if _FRONT_MATTER_RE.search(part) or _FRONT_MATTER_RE.search(title):
        penalty += 12
    if part in _INTRO_PARTS:
        penalty += 4
    if _EXERCISE_PART_RE.search(part):
        penalty += 5
    if summary.get("generic_part"):
        penalty += 3
    if summary.get("thin"):
        penalty += 2
    pages = summary.get("source_pages") or []
    if (
        pages
        and max(int(x) for x in pages if str(x).isdigit() or isinstance(x, int)) <= 2
        and penalty
    ):
        penalty += 2  # book front pages, not chapter content
    return penalty


def _is_ocr_noise(text: str) -> bool:
    """One markdown line that is OCR garbage, not teachable content."""
    import re

    t = text.strip(" -•*#")
    if not t:
        return False
    if "�" in t or _FRONT_MATTER_RE.search(t):
        return True
    if re.fullmatch(r"[0-9০-৯\s\-–—./]+", t):  # page-number fragment
        return True
    if re.search(r"(www\.|https?://|\.com\b|\.org\b)", t, re.I):
        return True
    tokens = t.split()
    # Mixed-script token (latin glued to Bangla): "kG-৯পরিফেরা" style.
    if any(re.search(r"[A-Za-z]", tok) and re.search(r"[\u0980-\u09FF]", tok) for tok in tokens):
        return True
    # Random latin caps inside Bangla, but keep real acronyms
    # (NCTB/DNA/SSC...): the old rule dropped those legit lines.
    has_bangla = bool(re.search(r"[\u0980-\u09FF]", t))
    caps = [
        tok.strip("!.,;:()") for tok in tokens if re.fullmatch(r"[A-Z]{3,}[!.,]?", tok.strip("-•*"))
    ]
    if has_bangla and any(c not in _KNOWN_ACRONYMS for c in caps):
        return True
    if any(re.fullmatch(r"[A-Z]{3,}!", tok) for tok in tokens):
        return True  # "ARCHES!" fragment, Bangla or not
    # Camel gibberish tokens (kG, xYz); pH is real chemistry.
    camel = [
        tok
        for tok in tokens
        if re.fullmatch(r"[a-z][A-Z][A-Za-z]*", tok.strip("-•*.,")) and tok.strip("-•*.,") != "pH"
    ]
    if len(camel) >= 2 or (camel and has_bangla and len(tokens) <= 6):
        return True
    if t.endswith("=") and len(tokens) <= 4:
        return True  # "Fc পথ =" fragment
    letters = sum(ch.isalpha() for ch in t)
    if len(t) >= 8 and letters < len(t) * 0.4 and "=" not in t:
        return True  # symbol soup
    if len(t) >= 8 and letters == 0:
        return True
    return False


def clean_note_markdown(markdown: str) -> str:
    """Drop OCR-garbage/front-matter lines before serving a note
    (audit 2026-12-25: "kG -৯পরিফেরা … ARCHES!", "Fc পথ =")."""
    out = []
    for line in (markdown or "").splitlines():
        text = line.strip(" -•*")
        if text and not text.startswith("#") and _is_ocr_noise(text):
            continue
        out.append(line)
    return "\n".join(out)


def get_note(note_id: str) -> dict[str, Any] | None:
    summary = (load_manifest().get("_by_id") or {}).get(note_id)
    if summary is None:
        return None
    note = load_shard(int(summary["class"])).get(note_id)
    if note is None:
        return None
    note = dict(note)
    if note.get("markdown"):
        note["markdown"] = clean_note_markdown(str(note["markdown"]))
    # One-word cut titles ("বাংলাদেশের", "ফসলের") -> chapter title.
    part = str(note.get("part") or note.get("title") or "")
    if part and len(part.split()) == 1 and note.get("chapter"):
        note["part"] = note["chapter"]
        note["title"] = note["chapter"]
    return note


def _norm(value: Any) -> str:
    return " ".join(str(value or "").strip().lower().split())


def _subject_compat(note_subject: Any, raw_subject: Any) -> bool:
    note_slug = _norm_subject(str(note_subject or "")) or ""
    slug = _norm_subject(str(raw_subject or "")) or ""
    if not slug:
        return True
    if not note_slug:
        return False
    return slug == note_slug or note_slug.startswith(slug + "_") or slug.startswith(note_slug + "_")


def filter_summaries(
    class_level: int | None = None,
    subject: str | None = None,
    chapter: str | None = None,
    part: str | None = None,
    q: str | None = None,
) -> list[dict[str, Any]]:
    """Filter the summaries index only; no shard is decoded for a list."""
    cls = shard_class(class_level)
    slug = _norm_subject(subject)
    chapter_norm = _norm(chapter)
    part_norm = _norm(part)
    # Drop punctuation/stopword tokens ("Grammar & Writing" -> grammar,
    # writing); requiring "&" in the haystack matched nothing.
    tokens = [
        tok
        for tok in _norm(q).split()
        if any(c.isalnum() for c in tok) and tok not in {"&", "and", "the", "of"}
    ]
    out = []
    for s in summaries():
        if cls is not None and s.get("class") != cls:
            continue
        if slug and not _subject_compat(s.get("subject"), slug):
            continue
        if chapter_norm:
            if chapter_norm.isdigit():
                if str(s.get("chapter_number")) != chapter_norm:
                    continue
            elif chapter_norm not in _norm(s.get("chapter")):
                continue
        if part_norm and part_norm not in _norm(s.get("part")):
            continue
        if tokens:
            haystack = " ".join(
                _norm(s.get(k)) for k in ("title", "chapter", "part", "subject", "book_name")
            )
            if not all(t in haystack for t in tokens):
                continue
        if s.get("part") and len(str(s["part"]).split()) == 1 and s.get("chapter"):
            s = {
                **s,
                "part": s["chapter"],
                "title": s.get("title")
                if len(str(s.get("title") or "").split()) > 1
                else s["chapter"],
            }
        out.append(s)
    if tokens or chapter_norm:
        # A search's first hit is what the study session opens, and
        # manifest order puts the chapter's ভূমিকা/front-matter first.
        # Rank exact-chapter, teachable parts ahead of intro/generic/
        # thin/exercise parts; browse (no q/chapter) keeps book order.
        query = " ".join(tokens) or chapter_norm
        indexed = list(enumerate(out))
        indexed.sort(
            key=lambda pair: (
                0 if _norm(pair[1].get("chapter")) == query else 1,
                note_quality_penalty(pair[1]),
                pair[0],
            )
        )
        out = [row for _idx, row in indexed]
    return out


def meta_payload(class_level: int | None) -> dict[str, Any]:
    manifest = load_manifest()
    structure = manifest.get("structure") or {}
    cls = shard_class(class_level)
    subjects_by_class = {c: sorted(subs) for c, subs in structure.items()}
    return {
        "dataset": manifest.get("dataset", "thinkbuddy-study-notes"),
        "version": manifest.get("version", 1),
        "generated_from": manifest.get("generated_from"),
        "total": manifest.get("note_count", len(summaries())),
        "thin_count": manifest.get("thin_count", 0),
        "by_class": manifest.get("by_class") or {},
        "class_labels": manifest.get("class_labels") or {},
        "shared_class_note": manifest.get("shared_class_note"),
        "classes": [6, 7, 8, 9, 10, 11, 12, 13],
        "subjects_by_class": subjects_by_class,
        # Filter structure (subject -> chapters -> parts) for one class
        # only, so the meta payload stays small.
        "structure_class": cls,
        "structure": structure.get(str(cls)) if cls is not None else {},
    }


_GENERIC_BULLET_RE = __import__("re").compile(
    r"(মূল পয়েন্টগুলো মনে করো|recall the main points|chapter opening|"
    r"generic study|not from the textbook)",
    __import__("re").I,
)


def excerpt_from_markdown(markdown: str, max_chars: int = 600) -> str:
    """First key-concept bullets of a note, as one short excerpt."""
    markdown = clean_note_markdown(markdown or "")
    bullets: list[str] = []
    in_key = False
    for line in markdown.splitlines():
        stripped = line.strip()
        if stripped.startswith("## "):
            in_key = "key concept" in stripped.lower()
            continue
        if in_key and stripped.startswith("- "):
            bullet = stripped[2:].strip()
            if bullet and not _GENERIC_BULLET_RE.search(bullet):
                bullets.append(bullet)
        if len(bullets) >= 4:
            break
    if not bullets:
        bullets = [
            ln.strip()[2:].strip()
            for ln in markdown.splitlines()
            if ln.strip().startswith("- ") and not _GENERIC_BULLET_RE.search(ln)
        ][:3]
    text = " • ".join(b for b in bullets if b)
    if len(text) > max_chars:
        text = text[:max_chars].rsplit(" ", 1)[0].rstrip(" ,;") + "…"
    return text


def match_note_for_topic(
    topic: dict[str, Any],
    class_level: int | None,
    exclude_ids: set[str] | None = None,
) -> dict[str, Any] | None:
    """Best summary for one study-loop topic / quiz mistake, else None.

    Subject must be compatible; the topic/chapter title must match a
    note chapter or part (exact beats containment). No match is honest
    None rather than a wrong-subject note.
    """
    title = _norm(topic.get("chapter") or topic.get("title"))
    subject = topic.get("subject_slug") or topic.get("subject")
    if not title and not subject:
        return None
    from core.curriculum.nctb_subjects import (
        parse_chapter_number,
        title_match_score,
        topic_title_candidates,
    )

    candidates = topic_title_candidates(topic, class_level)
    number = parse_chapter_number(
        topic.get("topic_id") or topic.get("id"),
        topic.get("chapter") or topic.get("title"),
        topic.get("chapter_number"),
    )
    cls = shard_class(class_level)
    best: tuple[int, int, dict[str, Any]] | None = None
    best_number_only: tuple[int, int, dict[str, Any]] | None = None
    for idx, s in enumerate(summaries()):
        if cls is not None and s.get("class") != cls:
            continue
        if exclude_ids and s.get("id") in exclude_ids:
            continue
        if subject and not _subject_compat(s.get("subject"), subject):
            continue
        title_score = title_match_score(candidates, str(s.get("chapter") or ""), [s.get("part")])
        from core.curriculum.nctb_subjects import chapter_number_score

        number_score = chapter_number_score(number, s.get("chapter_number"), s.get("chapter"))
        # Title match always wins; chapter number alone can point at a
        # different chapter in the note book's numbering.
        if title_score >= 6:  # exact/containment, not 1-token overlap
            # Same chapter, better part: intro/front-matter/generic/
            # thin/exercise parts lose to real content (Session 1 and
            # Today's Note showed ভূমিকা summaries). Still chosen when
            # they are the chapter's only notes -- no omission.
            score = title_score + number_score - note_quality_penalty(s)
            cand = (score, -idx, s)
            if best is None or cand[:2] > best[:2]:
                best = cand
        elif number_score > 0:
            cand = (number_score - note_quality_penalty(s), -idx, s)
            if best_number_only is None or cand[:2] > best_number_only[:2]:
                best_number_only = cand
    chosen = best or best_number_only
    return chosen[2] if chosen else None


def _best_note_with_content(
    topic: dict[str, Any], class_level: int | None, used: set[str]
) -> tuple[dict[str, Any], dict[str, Any], str] | None:
    """Best matched summary whose note actually has excerpt content.

    The top match can be an empty/front-matter shell after OCR
    cleaning; serving it made Today's Note generic. Try the next
    matches for the same topic before giving up (max 3 candidates).
    """
    tried: set[str] = set()
    fallback: tuple[dict[str, Any], dict[str, Any], str] | None = None
    for _ in range(3):
        summary = match_note_for_topic(topic, class_level, used | tried)
        if summary is None:
            break
        tried.add(summary["id"])
        note = get_note(summary["id"]) or {}
        excerpt = excerpt_from_markdown(note.get("markdown", ""), 600)
        if excerpt:
            return summary, note, excerpt
        if fallback is None:
            fallback = (summary, note, excerpt)
    return fallback


def matched_note_excerpts(
    topics: list[dict[str, Any]], class_level: int | None, limit: int = 3, max_chars: int = 600
) -> list[dict[str, Any]]:
    """Up to `limit` matched notes with excerpts (daily-note embedding)."""
    out: list[dict[str, Any]] = []
    used: set[str] = set()
    for topic in topics:
        if len(out) >= limit:
            break
        found = _best_note_with_content(topic, class_level, used)
        if found is None:
            continue
        summary, note, excerpt = found
        used.add(summary["id"])
        out.append(
            {
                "note_id": summary["id"],
                "title": summary.get("title"),
                "subject": summary.get("subject"),
                "chapter": summary.get("chapter"),
                "part": summary.get("part"),
                "class": summary.get("class"),
                "class_label": summary.get("class_label"),
                "thin": bool(summary.get("thin")),
                "source_pages": summary.get("source_pages") or [],
                "excerpt": excerpt[:max_chars],
            }
        )
    return out


def matched_full_notes(
    topics: list[dict[str, Any]], class_level: int | None, limit: int = 3
) -> list[dict[str, Any]]:
    """Matched notes with FULL markdown (daily-note topic sections)."""
    out: list[dict[str, Any]] = []
    used: set[str] = set()
    for topic in topics:
        if len(out) >= limit:
            break
        found = _best_note_with_content(topic, class_level, used)
        if found is None:
            continue
        summary, note, excerpt = found
        used.add(summary["id"])
        out.append(
            {
                "note_id": summary["id"],
                "title": summary.get("title"),
                "subject": summary.get("subject"),
                "chapter": summary.get("chapter"),
                "part": summary.get("part"),
                "class": summary.get("class"),
                "class_label": summary.get("class_label"),
                "thin": bool(summary.get("thin")),
                "source_pages": summary.get("source_pages") or [],
                "markdown": note.get("markdown", ""),
                "excerpt": excerpt,
                "task_title": topic.get("title"),
                "task_reason": topic.get("reason"),
                "task_kind": topic.get("kind"),
                "task_minutes": topic.get("minutes"),
            }
        )
    return out


def sample_note_excerpts(class_level: int = 9, limit: int = 3) -> list[dict[str, Any]]:
    """Deterministic demo sample: first non-thin notes of a few subjects."""
    topics = [{"subject": s, "title": ""} for s in ("physics", "math", "bangla")]
    picked = matched_note_excerpts(topics, class_level, limit)
    if picked:
        return picked
    return matched_note_excerpts([{"subject": "science", "title": ""}], class_level, limit)


# ---------------------------------------------------------------------------
# Endpoints (specific routes before /{note_id})
# ---------------------------------------------------------------------------
@router.get("/study-notes/meta", response_model=dict[str, Any])
async def study_notes_meta(
    request: Request,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    class_level: int | None = Query(None, ge=6, le=13),
) -> Response:
    """Coverage + filter structure; defaults to the student's own class.

    The serialized body is cached in-process per (class, group filter)
    and served with ETag + Cache-Control so repeat Revision opens are a
    304 instead of a ~170KB re-download.
    """
    is_demo = bool(getattr(current_user, "is_demo", False))
    effective = class_level or current_user.class_level or (9 if is_demo else None)

    allowed: Any = None
    group: Any = None
    personalized = False
    if not is_demo:
        from core.revision.personalization import allowed_subjects, load_state

        state = await load_state(db, current_user.id)
        allowed = allowed_subjects(state, effective)
        if allowed is not None:
            group = (state or {}).get("group")
            personalized = bool(state)

    manifest = load_manifest()
    cache_key = (
        effective,
        is_demo,
        group,
        frozenset(allowed) if allowed is not None else None,
        personalized,
        manifest.get("version"),
        manifest.get("note_count"),
    )
    hit = _META_CACHE.get(cache_key)
    if hit is None:
        payload = meta_payload(effective)
        if allowed is not None:
            from core.revision.personalization import subject_allowed

            payload["structure"] = {
                k: v
                for k, v in (payload.get("structure") or {}).items()
                if subject_allowed(k, allowed)
            }
            payload["subjects_by_class"] = {
                c: [x for x in subs if subject_allowed(x, allowed)]
                for c, subs in (payload.get("subjects_by_class") or {}).items()
            }
            payload["group"] = group
            payload["personalized"] = personalized
        payload["default_class"] = effective
        payload["is_demo_sample"] = is_demo
        body = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        etag = f'"{hashlib.sha256(body).hexdigest()}"'
        hit = (body, etag)
        _META_CACHE[cache_key] = hit
    body, etag = hit
    headers = {"ETag": etag, "Cache-Control": META_CACHE_CONTROL}
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers=headers)
    return Response(content=body, media_type="application/json", headers=headers)


@router.get("/study-notes", response_model=dict[str, Any])
async def list_study_notes(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    class_level: int | None = Query(None, ge=6, le=13),
    class_alias: int | None = Query(None, ge=6, le=10, alias="class"),
    subject: str | None = None,
    chapter: str | None = None,
    part: str | None = None,
    q: str | None = Query(None, max_length=200),
    limit: int = Query(20, ge=1, le=50),
    offset: int = Query(0, ge=0),
) -> dict[str, Any]:
    """Browse/filter note summaries only (never full markdown)."""
    effective = class_level or class_alias
    # Personalized: own group subjects only (Science never Accounting,
    # Commerce never Physics), ordered due/today/yesterday/upcoming.
    state = None
    allowed = None
    if not getattr(current_user, "is_demo", False):
        from core.revision.personalization import (
            allowed_subjects,
            load_state,
            order_personalized,
            subject_allowed,
        )

        state = await load_state(db, current_user.id)
        if effective is None:
            effective = (state or {}).get("class_level") or current_user.class_level
        allowed = allowed_subjects(state, effective)
    else:
        from core.revision.personalization import order_personalized, subject_allowed
    if effective is not None and effective >= 11:
        from core.hsc.router import hsc_notes

        rows = hsc_notes(effective, subject, q)
        if allowed is not None:
            rows = [n for n in rows if subject_allowed(n.get("subject"), allowed)]
        if state and offset == 0 and not subject and not q:
            rows = order_personalized(
                rows, state, effective, datetime.now(ZoneInfo("Asia/Dhaka")).date()
            )
        items = [
            {**{k: v for k, v in n.items() if k != "markdown"}, "basis": n.get("_basis")}
            for n in rows[offset : offset + limit]
        ]
        return {
            "total": len(rows),
            "items": items,
            "limit": limit,
            "offset": offset,
            "class_level": effective,
            "group": (state or {}).get("group"),
            "personalized": bool(state),
            "shard_class": effective,
        }
    rows = filter_summaries(effective, subject, chapter, part, q)
    if allowed is not None:
        rows = [r for r in rows if subject_allowed(r.get("subject"), allowed)]
    if state and offset == 0 and not subject and not chapter and not q:
        rows = order_personalized(
            rows, state, effective, datetime.now(ZoneInfo("Asia/Dhaka")).date()
        )
    items = [
        {**{k: v for k, v in s.items() if k != "markdown"}, "basis": s.get("_basis")}
        for s in rows[offset : offset + limit]
    ]
    return {
        "total": len(rows),
        "items": items,
        "limit": limit,
        "offset": offset,
        "class_level": effective,
        "group": (state or {}).get("group"),
        "personalized": bool(state),
        "shard_class": shard_class(effective),
    }


@router.get("/study-notes/{note_id}", response_model=dict[str, Any])
async def get_study_note(
    note_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    """One full note (markdown + source pages); shard decoded lazily."""
    if note_id.startswith("hsc-note-"):
        from core.hsc.router import hsc_note_by_id

        _n = hsc_note_by_id(note_id)
        if _n:
            return {**_n, "version": 2}
    note = await run_in_threadpool(get_note, note_id)
    if note is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "STUDY_NOTE_NOT_FOUND", "message": "Study note not found."},
        )
    return {**note, "version": load_manifest().get("version", 1)}


# ---------------------------------------------------------------------------
# DeepSeek polish, on demand only
# ---------------------------------------------------------------------------
class PolishIn(BaseModel):
    lang: Literal["bn", "en"] | None = None
    student_id: uuid.UUID | None = None  # parent/admin only; students = me


def polish_max_tokens() -> int:
    try:
        value = int(os.getenv("NOTES_POLISH_MAX_TOKENS", "600"))
    except ValueError:
        value = 600
    return max(100, min(800, value))


def estimate_polish_cost(tokens_in: int, tokens_out: int) -> dict[str, float]:
    usd = (
        max(0, tokens_in) * COST_IN_PER_1M_USD + max(0, tokens_out) * COST_OUT_PER_1M_USD
    ) / 1_000_000
    return {"cost_usd": round(usd, 6), "cost_bdt": round(usd * BDT_PER_USD, 4)}


def _polish_cache_key(note_id: str, version: Any, lang: str, model: str) -> str:
    return f"tb:notes_polish:v{version}:{note_id}:{lang}:{model}"


async def _cache_get(key: str) -> dict[str, Any] | None:
    hit = _POLISH_MEM_CACHE.get(key)
    if hit is not None:
        _POLISH_MEM_CACHE.move_to_end(key)
        return hit
    try:
        from core.common.redis import get_redis_client

        raw = await get_redis_client().get(key)
        if raw:
            value = json.loads(raw)
            if isinstance(value, dict) and value.get("markdown"):
                _cache_put_mem(key, value)
                return value
    except Exception:
        logger.debug("notes polish redis get failed", exc_info=True)
    return None


def _cache_put_mem(key: str, value: dict[str, Any]) -> None:
    _POLISH_MEM_CACHE[key] = value
    _POLISH_MEM_CACHE.move_to_end(key)
    while len(_POLISH_MEM_CACHE) > _POLISH_MEM_MAX:
        _POLISH_MEM_CACHE.popitem(last=False)


async def _cache_put(key: str, value: dict[str, Any]) -> None:
    _cache_put_mem(key, value)
    try:
        from core.common.redis import get_redis_client

        await get_redis_client().set(
            key, json.dumps(value, ensure_ascii=False), ex=POLISH_CACHE_TTL
        )
    except Exception:
        logger.debug("notes polish redis set failed", exc_info=True)


def _polish_messages(note: dict[str, Any], lang: str) -> list[dict[str, str]]:
    language = "Bangla (Bangla script)" if lang == "bn" else "English"
    system = (
        "You polish one school study note. Rewrite it cleanly in "
        f"{language} using ONLY facts already in the note: never add a "
        "fact, formula, date or example that is not there. Fix obvious "
        "OCR garble only when the intended word is unambiguous. Keep the "
        "markdown headings (Key concepts / Definitions, formulas & rules "
        "/ Worked example / Common mistakes / Quick revision), keep any "
        "thin-source warning, and keep the Source pages line unchanged. "
        "Be concise: this is a revision note, not an essay."
    )
    return [
        {"role": "system", "content": system},
        {"role": "user", "content": str(note.get("markdown") or "")},
    ]


def _fallback(
    note: dict[str, Any], lang: str, reason: str, quota: dict[str, Any], is_demo: bool
) -> dict[str, Any]:
    """Deterministic fallback: the original note, honestly labelled."""
    return {
        "id": note["id"],
        "polished": False,
        "cached": False,
        "markdown": note.get("markdown", ""),
        "model": None,
        "lang": lang,
        "tokens_in": 0,
        "tokens_out": 0,
        "cost_usd": 0.0,
        "cost_bdt": 0.0,
        "quota": quota,
        "is_demo_sample": is_demo,
        "fallback_reason": reason,
    }


async def _resolve_gateway(db: AsyncSession) -> Any | None:
    """Active LLM gateway (admin DB config first, then env); test seam."""
    try:
        from core.chat.llm import get_active_llm_gateway

        return await get_active_llm_gateway(db)
    except Exception:
        logger.exception("notes polish: gateway lookup failed")
        return None


@router.post("/study-notes/{note_id}/polish", response_model=dict[str, Any])
async def polish_study_note(
    note_id: str,
    payload: PolishIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    """Polish one note with DeepSeek, shared-cache first.

    Cached polishes are free for everyone (including the demo account).
    An uncached polish costs one of the student's 5/day; the demo
    account never triggers a paid call and never writes.
    """
    note = await run_in_threadpool(get_note, note_id)
    if note is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "STUDY_NOTE_NOT_FOUND", "message": "Study note not found."},
        )
    is_demo = bool(getattr(current_user, "is_demo", False))
    lang = payload.lang or (
        "en" if (current_user.locale or "") == "en" else note.get("language") or "bn"
    )
    if lang not in ("bn", "en"):
        lang = "bn"
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    quota = {"limit": POLISH_DAILY_LIMIT, "used_today": 0, "remaining": POLISH_DAILY_LIMIT}

    if current_user.role == "student" or is_demo:
        target_id = current_user.id
    elif payload.student_id:
        target_id = await resolve_student_id(current_user, db, payload.student_id)
    else:
        target_id = current_user.id

    gateway = await _resolve_gateway(db)
    model = getattr(gateway, "primary_model", None) or os.getenv("DEEPSEEK_MODEL", "deepseek-chat")
    version = load_manifest().get("version", 1)
    key = _polish_cache_key(note_id, version, lang, model)

    cached = await _cache_get(key)
    if cached is not None:
        return {
            "id": note_id,
            "polished": True,
            "cached": True,
            "markdown": cached["markdown"],
            "model": cached.get("model") or model,
            "lang": lang,
            "tokens_in": 0,
            "tokens_out": 0,
            "cost_usd": 0.0,
            "cost_bdt": 0.0,
            "quota": quota,
            "is_demo_sample": is_demo,
            "fallback_reason": None,
        }
    if is_demo:
        return _fallback(note, lang, "demo_cached_only", quota, True)
    if gateway is None:
        return _fallback(note, lang, "no_llm_configured", quota, False)
    if not (
        str(model).lower().startswith("deepseek")
        or "deepseek.com" in str(getattr(gateway, "api_base", ""))
    ):
        return _fallback(note, lang, "provider_not_deepseek", quota, False)

    # Per-student daily cap on uncached polishes (ai_adjustments, no
    # migration; same store as revision-card marks / daily notes).
    from core.planner.models import StudentStudySettings

    row = (
        await db.execute(
            select(StudentStudySettings).where(StudentStudySettings.student_id == target_id)
        )
    ).scalar_one_or_none()
    adjustments = dict(row.ai_adjustments or {}) if row is not None else {}
    polish_state = dict(adjustments.get(POLISH_KEY) or {})
    used = (
        int(polish_state.get("count") or 0) if polish_state.get("date") == today.isoformat() else 0
    )
    quota = {
        "limit": POLISH_DAILY_LIMIT,
        "used_today": used,
        "remaining": max(0, POLISH_DAILY_LIMIT - used),
    }
    if used >= POLISH_DAILY_LIMIT:
        return _fallback(note, lang, "daily_limit_reached", quota, False)
    from core.chat.cost_limit import check_cost_limit

    if not (await check_cost_limit(db, target_id))["allowed"]:
        return _fallback(note, lang, "monthly_cost_limit_reached", quota, False)
    await db.rollback()  # do not hold a DB transaction across the AI call

    try:
        result = await gateway.generate_chat(
            _polish_messages(note, lang), timeout=35.0, max_tokens=polish_max_tokens()
        )
    except Exception:
        logger.exception("notes polish: DeepSeek call failed")
        return _fallback(note, lang, "llm_call_failed", quota, False)
    content = (getattr(result, "content", "") or "").strip()
    result_model = getattr(result, "model", None) or model
    if (
        not content
        or result_model == "upstream-error"
        or len(content) < 0.4 * len(str(note.get("markdown") or ""))
    ):
        return _fallback(note, lang, "llm_output_unusable", quota, False)

    tokens_in = int(getattr(result, "tokens_in", 0) or 0)
    tokens_out = int(getattr(result, "tokens_out", 0) or 0)
    cost = estimate_polish_cost(tokens_in, tokens_out)
    await _cache_put(
        key,
        {
            "markdown": content,
            "model": result_model,
            "lang": lang,
            "tokens_in": tokens_in,
            "tokens_out": tokens_out,
            **cost,
            "created_date": today.isoformat(),
        },
    )

    # Record quota + history for the admin notes_polish aggregate, and
    # token usage on the student's daily counter (not a chat message).
    try:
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
        polish_state = dict(adjustments.get(POLISH_KEY) or {})
        used_now = (
            int(polish_state.get("count") or 0)
            if polish_state.get("date") == today.isoformat()
            else 0
        )
        history = list(polish_state.get("history") or [])
        history.append(
            {
                "note_id": note_id,
                "date": today.isoformat(),
                "lang": lang,
                "model": result_model,
                "tokens_in": tokens_in,
                "tokens_out": tokens_out,
                "total_tokens": tokens_in + tokens_out,
                **cost,
            }
        )
        adjustments[POLISH_KEY] = {
            "date": today.isoformat(),
            "count": used_now + 1,
            "history": history[-200:],
        }
        row.ai_adjustments = adjustments  # reassign: JSONB change tracked
        await db.commit()
        quota = {
            "limit": POLISH_DAILY_LIMIT,
            "used_today": used_now + 1,
            "remaining": max(0, POLISH_DAILY_LIMIT - used_now - 1),
        }
    except Exception:
        logger.exception("notes polish: quota/history record failed")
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
        logger.exception("notes polish: record_usage failed")

    return {
        "id": note_id,
        "polished": True,
        "cached": False,
        "markdown": content,
        "model": result_model,
        "lang": lang,
        "tokens_in": tokens_in,
        "tokens_out": tokens_out,
        **cost,
        "quota": quota,
        "is_demo_sample": False,
        "fallback_reason": None,
    }
