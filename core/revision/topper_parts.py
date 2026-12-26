"""Topper notes system: chapters split into one-day broad-point parts.

User direction 2026-12-23: every chapter is split into broad-point
parts sized for one day, each part has ONE pre-made topper-style note
(demo approved: short lines, arrows, 🔵 definition bullets, 🔴 formula,
সহজ কথায়, ⚠️ exam trap, ⭐ only the important, CQ/board use, 30-second
summary, self-check with answers at the bottom, revision dates).
Notes are pre-made from the stored datasets (Class 6-10 real notes
6,792 + HSC/admission original notes 908) and rendered deterministically
-- reading a part note costs 0 AI tokens and is never re-read/re-paid.
Only a student-requested edit/personal layer uses DeepSeek, capped
(existing daily-note personal layer / note polish).

Part size is mapped per subject, not one-size: difficulty, numerical
load, memorization load and reading load decide how many stored notes
make one part and how many minutes that part is planned for.
Math-like subjects get small parts with more minutes (practice time);
reading/memorization subjects get larger parts; languages can be read
more per day but grammar rules stay small. See SUBJECT_PROFILES --
the mapping table is also exposed at GET /topper-parts/meta.

Routine match: study-loop topics are matched to part ids
(match_part_for_topic / attach_parts_to_state); routine tasks carry
part_id + note_ids; Today's Note renders today's part notes; part
progress (studied / score / revision ladder dates) is stored per
student in ai_adjustments["topper_parts_v1"] (no migration, demo
never writes).

RAM: parts are derived from the summaries manifest / HSC manifest
headings only. Full note markdown is decoded from the existing
per-class / per-subject shards only when a part note is opened
(existing lazy LRU + idle unload), so no new corpus sits in RAM.
"""

from __future__ import annotations

import hashlib
import logging
import re
import uuid
from datetime import date, datetime, timedelta
from typing import Annotated, Any, Literal, cast
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Query, status
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from starlette.concurrency import run_in_threadpool

from core.auth.dependencies import get_current_user
from core.auth.models import User
from core.common.database import get_db_session

logger = logging.getLogger(__name__)
router = APIRouter(tags=["Topper Parts"])
STATE_KEY = "topper_parts_v1"
# Spaced revision after studying a part: next day, then widening.
# (Routine ladder 7/16/30/45 + final 60-day consolidation.)
REVISION_OFFSETS_DAYS = (7, 16, 30, 45, 60)


# ---------------------------------------------------------------------------
# Per-subject part-size mapping.
# notes_per_part: stored broad-point notes grouped into one part.
# minutes: planned study minutes for one part (practice included).
# loads are 1 (low) .. 5 (high) and explain WHY the size is what it is.
# ---------------------------------------------------------------------------
def _p(
    notes: Any,
    minutes: Any,
    difficulty: Any,
    numerical: Any,
    memorization: Any,
    reading: Any,
    why: Any,
) -> Any:
    return {
        "notes_per_part": notes,
        "minutes": minutes,
        "difficulty": difficulty,
        "numerical_load": numerical,
        "memorization_load": memorization,
        "reading_load": reading,
        "why": why,
    }


SUBJECT_PROFILES: dict[str, dict[str, Any]] = {
    # Numerical / problem-solving: small parts, long practice time.
    "math": _p(2, 45, 5, 5, 2, 2, "প্রতিটা type হাতে অঙ্ক করে শিখতে হয় → ছোট part, বেশি সময়"),
    "higher_math": _p(2, 50, 5, 5, 2, 2, "HSC level অঙ্ক + প্রমাণ → সবচেয়ে ছোট part"),
    "physics": _p(3, 45, 5, 5, 3, 3, "সূত্র + numerical + concept → medium part, practice সহ"),
    "chemistry": _p(3, 40, 4, 4, 4, 3, "বিক্রিয়া মুখস্থ + অঙ্ক দুটোই → medium"),
    "accounting": _p(2, 45, 4, 5, 2, 2, "হিসাবের ধাপ হাতে করতে হয় → ছোট part"),
    "finance": _p(3, 40, 4, 4, 3, 3, "সূত্রের অঙ্ক + ধারণা → medium"),
    "aptitude": _p(3, 30, 4, 4, 1, 2, "speed practice → ছোট timed part"),
    # Concept + memorization science.
    "biology": _p(4, 40, 3, 1, 5, 4, "চিত্র + নাম মুখস্থ বেশি, অঙ্ক নেই → বড় part চলবে"),
    "science": _p(3, 40, 4, 3, 3, 3, "জুনিয়র বিজ্ঞান: concept + ছোট অঙ্ক → medium"),
    "ict": _p(3, 35, 3, 3, 3, 3, "ধারণা + number system practice → medium"),
    "geography": _p(4, 35, 3, 2, 4, 4, "মানচিত্র/তথ্য মুখস্থ → medium-large"),
    "agriculture": _p(4, 30, 2, 1, 4, 3, "বর্ণনামূলক, সহজ → বড় part"),
    "home_science": _p(4, 30, 2, 1, 3, 3, "বর্ণনামূলক → বড় part"),
    "physical_education": _p(5, 25, 1, 1, 3, 3, "সহজ তথ্য → বড় part, কম সময়"),
    "arts": _p(5, 25, 1, 1, 3, 3, "সহজ বর্ণনা → বড় part"),
    "career": _p(5, 25, 1, 1, 2, 3, "সহজ বর্ণনা → বড় part"),
    # Languages: reading can be more per day; grammar rules stay small.
    "bangla": _p(5, 35, 2, 0, 3, 5, "গল্প/কবিতা পড়া বেশি করা যায় → বড় part"),
    "english": _p(5, 35, 2, 0, 3, 5, "reading/vocab বেশি পড়া যায় → বড় part"),
    "bangla_grammar": _p(3, 35, 4, 0, 4, 3, "নিয়ম + ব্যতিক্রম মুখস্থ → ছোট part"),
    "english_grammar": _p(3, 35, 4, 0, 4, 3, "rule + structure practice → ছোট part"),
    # Humanities / commerce theory: reading + memorization.
    "bgs": _p(4, 35, 3, 0, 4, 5, "তথ্য/তারিখ মুখস্থ + পড়া → medium-large"),
    "history": _p(4, 35, 3, 0, 5, 5, "তারিখ/ঘটনা মুখস্থ → medium-large, revision জরুরি"),
    "civics": _p(4, 35, 3, 0, 4, 4, "ধারণা + অনুচ্ছেদ মুখস্থ → medium-large"),
    "economics": _p(3, 40, 4, 3, 3, 4, "graph/হিসাব + ধারণা → medium"),
    "business": _p(4, 35, 3, 2, 3, 4, "বর্ণনা + ছোট হিসাব → medium-large"),
    "business_org": _p(4, 35, 3, 2, 3, 4, "বর্ণনামূলক ব্যবসায় → medium-large"),
    "logic": _p(3, 35, 4, 2, 3, 3, "যুক্তির ধাপ বুঝতে সময় → medium"),
    "sociology": _p(4, 30, 2, 0, 4, 4, "বর্ণনা + সংজ্ঞা → medium-large"),
    "islam": _p(4, 30, 2, 0, 5, 4, "আয়াত/হাদিস অর্থ মুখস্থ → medium-large, বই মিলিয়ে"),
    "gk": _p(5, 25, 2, 0, 5, 3, "তথ্য ঝালাই → বড় part, ছোট সময়, বারবার revision"),
}
DEFAULT_PROFILE = _p(3, 35, 3, 2, 3, 3, "default medium part")
_ALIASES = {
    "general_math": "math",
    "mathematics": "math",
    "higher-math": "higher_math",
    "bangladesh_studies": "bgs",
    "bangladesh_and_global_studies": "bgs",
    "business_organisation": "business_org",
    "business_organization": "business_org",
    "general_knowledge": "gk",
    "religion": "islam",
    "islamic_studies": "islam",
    "computer": "ict",
    "information_and_communication_technology": "ict",
}


def profile_for(subject: Any) -> dict[str, Any]:
    slug = re.sub(r"[^a-z0-9]+", "_", str(subject or "").lower()).strip("_")
    slug = _ALIASES.get(slug, slug)
    return SUBJECT_PROFILES.get(slug, DEFAULT_PROFILE)


def subject_slug(subject: Any) -> str:
    # Catalog slugs (c9_higher_math, c9_ict_sci, c9_general_math,
    # c9_religion_sci) -> dataset slug; see curriculum bridge.
    from core.curriculum.nctb_subjects import normalize_subject_slug

    slug = normalize_subject_slug(subject)
    return _ALIASES.get(slug, slug)


# ---------------------------------------------------------------------------
# Part building (deterministic; manifest/headings only, no shard decode)
# ---------------------------------------------------------------------------
def _part_id(class_level: int, subject: str, chapter: str, index: int) -> str:
    digest = hashlib.sha256(f"{class_level}|{subject}|{chapter}".encode()).hexdigest()[:8]
    return f"tp-c{class_level}-{subject}-{digest}-{index + 1}"


def _chunk(rows: list[dict[str, Any]], size: int) -> list[list[dict[str, Any]]]:
    return [rows[i : i + size] for i in range(0, len(rows), size)]


def build_parts(class_level: int, subject: str | None = None) -> list[dict[str, Any]]:
    """All parts for a class (optionally one subject), chapter order kept."""
    if class_level >= 11:
        return _hsc_parts(class_level, subject)
    from core.revision.study_notes import filter_summaries, shard_class

    rows = filter_summaries(class_level, subject)
    parts: list[dict[str, Any]] = []
    chapters: dict[tuple[str, str], list[dict[str, Any]]] = {}
    order: list[tuple[str, str]] = []
    for row in rows:
        key = (str(row.get("subject")), str(row.get("chapter") or ""))
        if key not in chapters:
            chapters[key] = []
            order.append(key)
        chapters[key].append(row)
    cls = shard_class(class_level) or class_level
    for subj, chapter in order:
        prof = profile_for(subj)
        # Real broad points first: thin/generic front-matter notes last.
        notes = sorted(
            chapters[(subj, chapter)],
            key=lambda n: (bool(n.get("thin")), bool(n.get("generic_part"))),
        )
        for idx, group in enumerate(_chunk(notes, prof["notes_per_part"])):
            pages = sorted({p for n in group for p in (n.get("source_pages") or [])})
            parts.append(
                {
                    "part_id": _part_id(cls, subj, chapter, idx),
                    "class_level": class_level,
                    "subject": subj,
                    "book_name": group[0].get("book_name"),
                    "chapter": chapter.replace("ধবনি", "ধ্বনি"),
                    "chapter_number": group[0].get("chapter_number"),
                    "part_index": idx + 1,
                    "part_count": len(_chunk(notes, prof["notes_per_part"])),
                    "title": f"{chapter.replace('ধবনি', 'ধ্বনি')} — Part {idx + 1}",
                    "broad_points": [n.get("part") or n.get("title") for n in group],
                    "note_ids": [n["id"] for n in group],
                    "source_pages": pages,
                    "minutes": prof["minutes"],
                    "profile": prof,
                    "revision_offsets_days": list(REVISION_OFFSETS_DAYS),
                }
            )
    return parts


def _hsc_parts(class_level: int, subject: str | None) -> list[dict[str, Any]]:
    from core.hsc.router import hsc_notes

    rows = hsc_notes(class_level=class_level, subject=subject)
    parts: list[dict[str, Any]] = []
    chapters: dict[tuple[str, str], list[dict[str, Any]]] = {}
    order: list[tuple[str, str]] = []
    for row in rows:
        key = (str(row.get("subject")), str(row.get("chapter") or ""))
        if key not in chapters:
            chapters[key] = []
            order.append(key)
        chapters[key].append(row)
    for subj, chapter in order:
        prof = profile_for(subj)
        notes = chapters[(subj, chapter)]
        groups = _chunk(notes, prof["notes_per_part"])
        for idx, group in enumerate(groups):
            parts.append(
                {
                    "part_id": _part_id(class_level, subj, chapter, idx),
                    "class_level": class_level,
                    "subject": subj,
                    "book_name": None,
                    "chapter": chapter,
                    "chapter_number": None,
                    "part_index": idx + 1,
                    "part_count": len(groups),
                    "title": f"{chapter} — Part {idx + 1}",
                    "broad_points": [n.get("part") or n.get("title") for n in group],
                    "note_ids": [n["id"] for n in group],
                    "source_pages": [],
                    "minutes": prof["minutes"],
                    "profile": prof,
                    "revision_offsets_days": list(REVISION_OFFSETS_DAYS),
                }
            )
    return parts


def part_by_id(part_id: str) -> dict[str, Any] | None:
    m = re.match(r"tp-c(\d+)-([a-z0-9_]+)-[0-9a-f]{8}-\d+$", part_id or "")
    if not m:
        return None
    for part in build_parts(int(m.group(1)), m.group(2)):
        if part["part_id"] == part_id:
            return part
    return None


def counts_by_class_subject() -> dict[str, Any]:
    out: dict[str, Any] = {}
    for cls in (6, 7, 8, 9, 10, 11, 12, 13):
        parts = build_parts(cls)
        by_subject: dict[str, int] = {}
        for part in parts:
            by_subject[part["subject"]] = by_subject.get(part["subject"], 0) + 1
        out[str(cls)] = {
            "parts": len(parts),
            "by_subject": by_subject,
            "notes": sum(len(p["note_ids"]) for p in parts),
        }
    return out


# ---------------------------------------------------------------------------
# Routine match: topic -> part(s)
# ---------------------------------------------------------------------------
def _norm(value: Any) -> str:
    return " ".join(str(value or "").lower().split())


def match_part_for_topic(topic: dict[str, Any], class_level: int | None) -> dict[str, Any] | None:
    """Best part for one routine topic (subject + chapter/title match).

    Deterministic and honest: no subject-compatible chapter match ->
    None, never a wrong-subject part. Progress-aware callers pass the
    student's next unfinished part via attach_parts_to_state.
    """
    if not class_level:
        return None
    from core.curriculum.nctb_subjects import (
        parse_chapter_number,
        title_match_score,
        topic_title_candidates,
    )

    subject = topic.get("subject_slug") or topic.get("subject")
    candidates = topic_title_candidates(topic, class_level)
    number = parse_chapter_number(
        topic.get("topic_id") or topic.get("id"),
        topic.get("chapter") or topic.get("title"),
        topic.get("chapter_number"),
    )
    parts = build_parts(class_level, subject_slug(subject) or None)
    if subject and not parts:  # subject slug unknown to dataset
        parts = build_parts(class_level)
    from core.curriculum.nctb_subjects import chapter_number_score

    best: tuple[int, dict[str, Any]] | None = None
    best_number_only: tuple[int, dict[str, Any]] | None = None
    for part in parts:
        if subject:
            part_slug, want_slug = subject_slug(part["subject"]), subject_slug(subject)
            # bangla <-> bangla_grammar, english <-> english_grammar
            if not (
                part_slug == want_slug
                or part_slug.startswith(want_slug + "_")
                or want_slug.startswith(part_slug + "_")
            ):
                continue
        title_score = title_match_score(candidates, part["chapter"], part.get("broad_points"))
        # Chapter number is only a tie-break/fallback: note books can
        # number a different chapter with the same number (ধ্বনি ও বর্ণ
        # matched একুশের গান on number alone), so a title match always
        # wins and number-only is used only when no title matches.
        number_score = chapter_number_score(number, part.get("chapter_number"), part["chapter"])
        if title_score >= 6:  # exact/containment, not 1-token overlap
            cand = (title_score + number_score, part)
            if best is None or cand[0] > best[0]:
                best = cand
        elif number_score > 0:
            cand = (number_score, part)
            if best_number_only is None or cand[0] > best_number_only[0]:
                best_number_only = cand
    chosen = best or best_number_only
    return chosen[1] if chosen and chosen[0] > 0 else None


def attach_parts_to_state(
    state: dict[str, Any],
    progress: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Give every routine topic its next unfinished part (in place copy).

    A topic (chapter) maps to its parts in order; the student's part
    progress decides which part is next, so routine and notes always
    match even though every student's routine differs.
    """
    progress = progress or {}
    class_level = state.get("class_level")
    topics = []
    for topic in state.get("topics") or []:
        item = dict(topic)
        part = None
        if class_level:
            best = match_part_for_topic(item, int(class_level))
            if best is not None:
                # All parts of the matched chapter, in order; progress
                # decides which part is next for this student.
                candidates = sorted(
                    (
                        p
                        for p in build_parts(int(class_level), best["subject"])
                        if p["chapter"] == best["chapter"]
                    ),
                    key=lambda p: p["part_index"],
                )
                part = next(
                    (
                        p
                        for p in candidates
                        if (progress.get(p["part_id"]) or {}).get("status") != "done"
                    ),
                    candidates[-1] if candidates else best,
                )
        if part:
            item["part_id"] = part["part_id"]
            item["part_title"] = part["title"]
            item["part_index"] = part["part_index"]
            item["part_count"] = part["part_count"]
            item["note_ids"] = part["note_ids"]
            item["part_minutes"] = part["minutes"]
            item["broad_points"] = part["broad_points"]
        topics.append(item)
    return {**state, "topics": topics}


# ---------------------------------------------------------------------------
# Topper note rendering for one part (0 tokens, deterministic)
# ---------------------------------------------------------------------------
def _full_notes(part: dict[str, Any]) -> list[dict[str, Any]]:
    notes = []
    for note_id in part["note_ids"]:
        if note_id.startswith("hsc-note-"):
            from core.hsc.router import hsc_note_by_id

            note = hsc_note_by_id(note_id)
        else:
            from core.revision.study_notes import get_note

            note = get_note(note_id)
        if note:
            notes.append(note)
    return notes


def render_topper_note(part: dict[str, Any], locale: str = "bn", today: date | None = None) -> str:
    """Pre-made topper note for one part, demo style, broader bullets."""
    from core.revision.daily_notes import _teacher_enrich, parse_note_sections

    en = locale == "en"
    today = today or datetime.now(ZoneInfo("Asia/Dhaka")).date()
    subject = part["subject"].replace("_", " ").title()
    pages = part.get("source_pages") or []
    page_text = (
        f" · pp. {pages[0]}–{pages[-1]}" if len(pages) > 1 else f" · p. {pages[0]}" if pages else ""
    )
    lines = [
        f"# {part['chapter']} — Part {part['part_index']}/{part['part_count']}{page_text}",
        "",
        f"**{subject}** · Class {part['class_level']} · "
        f"⏱ {part['minutes']} min · "
        + ("broad points: " if en else "broad point: ")
        + " → ".join(str(b) for b in part["broad_points"] if b),
        "",
        "🔵 "
        + ("definition" if en else "সংজ্ঞা")
        + " · 🔴 "
        + ("formula/exception" if en else "সূত্র/ব্যতিক্রম")
        + " · ⚠️ "
        + ("exam trap" if en else "পরীক্ষার ফাঁদ")
        + " · ⭐ "
        + ("very important" if en else "খুব গুরুত্বপূর্ণ"),
    ]
    summary: list[str] = []
    checks: list[tuple[str, str]] = []
    for note in _full_notes(part):
        title = str(note.get("part") or note.get("title") or part["chapter"])
        sections = parse_note_sections(note.get("markdown", ""))
        for _k in sections:  # drop honest-empty placeholders; enrich fills
            sections[_k] = [
                b for b in sections[_k] if "none invented" not in b and "No definition" not in b
            ]
        if not any(sections.values()):
            md = str(note.get("markdown") or "")
            bullets = [
                ln.strip("-•* ").strip()
                for ln in md.splitlines()
                if ln.strip().startswith(("-", "•", "*"))
            ]
            sections["core"] = [b for b in bullets if len(b) > 18][:8]
        sections = _teacher_enrich(sections, title, subject, en)
        lines += ["", f"## {title}"]
        # 🔵 Definition: broader bullets -- what / why / unit / example / trap
        lines += ["", "### 🔵 " + ("Definition" if en else "সংজ্ঞা")]
        for bullet in sections.get("defs", [])[:8]:
            lines.append(f"- {bullet}")
        if sections.get("core"):
            lines += ["", "### " + ("Core points" if en else "মূল পয়েন্ট")]
            for bullet in sections["core"][:8]:
                lines.append(f"- {bullet} →")
                if len(summary) < 5:
                    summary.append(bullet)
        formula = [b for b in sections.get("defs", []) if "=" in b or "→" in b]
        if formula:
            lines += ["", "### 🔴 " + ("Formula / rule" if en else "সূত্র / নিয়ম")]
            lines += [f"- ⭐ {b}" for b in formula[:5]]
        for bullet in sections.get("intuition", [])[:2]:
            lines += ["", f"**{'In simple words' if en else 'সহজ কথায়'}:** {bullet}"]
        if sections.get("example"):
            lines += ["", "### " + ("Worked example" if en else "উদাহরণ")]
            lines += [f"- {b}" for b in sections["example"][:5]]
        for bullet in sections.get("memory", [])[:2]:
            lines += ["", f"🧠 {bullet}"]
        if sections.get("mistakes"):
            lines += ["", "### ⚠️ " + ("Exam traps" if en else "পরীক্ষার ফাঁদ")]
            lines += [f"- ⚠️ {b}" for b in sections["mistakes"][:5]]
        if sections.get("revision"):
            lines += ["", "### " + ("Quick revision" if en else "দ্রুত রিভিশন")]
            lines += [f"- [ ] {b}" for b in sections["revision"][:5]]
        # Self-check from this broad point (answer = definition/formula)
        answer = (sections.get("defs") or sections.get("core") or [""])[0]
        if answer:
            checks.append(
                (
                    (
                        f"What is {title}? Say it in one line, then the formula/rule."
                        if en
                        else f"{title} কাকে বলে? এক লাইনে বলো, তারপর সূত্র/নিয়মটা বলো।"
                    ),
                    answer,
                )
            )
    # Video-derived teaching hints (own words, provenance in dataset;
    # repair thin notes with trap/shortcut/example type, 0 tokens)
    try:
        from core.chat.video_hints import search_video_hints

        _vh = search_video_hints(
            f"{part['chapter']} {' '.join(str(b) for b in part['broad_points'])}",
            part["class_level"],
            part["subject"],
            limit=1,
        )
    except Exception:
        _vh = []
    for _e in _vh:
        lines += [
            "",
            "### 🎯 " + ("How to learn this part" if en else "এই part শেখার কৌশল"),
            f"- {_e['approach']} →",
            f"- ⚠️ {_e['mistakes']}",
            f"- 🔴 {_e['shortcut']}",
            f"- {'Example type' if en else 'উদাহরণের ধরন'}: {_e['example_type']}",
        ]
    # CQ / board use (subject-aware, generic-safe)
    lines += [
        "",
        "### " + ("CQ / board use" if en else "CQ / বোর্ডে ব্যবহার"),
        "- "
        + (
            "ক: definition from 🔵 · খ: explain with সহজ কথায় · "
            "গ/ঘ: formula/example steps, unit + trap check ⚠️"
            if not en
            else "ক: definition · খ: explain simply · গ/ঘ: formula "
            "steps with units, watch the ⚠️ traps"
        ),
    ]
    # 30-second summary: exactly 5 lines
    while len(summary) < 5 and checks:
        summary.append(checks[len(summary) % len(checks)][1])
    lines += ["", "## ⚡ " + ("30 seconds: whole part" if en else "৩০ সেকেন্ডে পুরো part")]
    lines += [f"{i}. {s}" for i, s in enumerate(summary[:5], 1)]
    # Self-check 5, answers at the very bottom
    while len(checks) < 5 and summary:
        checks.append(
            (
                (
                    "Say the definition + formula of this part out loud."
                    if en
                    else "এই part-এর সংজ্ঞা + সূত্র মুখে বলো।"
                ),
                summary[len(checks) % len(summary)],
            )
        )
    lines += ["", "## ✍️ " + ("Check yourself" if en else "নিজেকে যাচাই")]
    lines += [f"{i}. {q}" for i, (q, _a) in enumerate(checks[:5], 1)]
    revision_dates = [(today + timedelta(days=d)).isoformat() for d in REVISION_OFFSETS_DAYS]
    lines += [
        "",
        "## 🔁 Revision",
        "- "
        + ("পড়ার ৭ দিন পর প্রথম revision → " if not en else "First revision 7 days after studying → ")
        + " → ".join(f"{d} " + ("দিন" if not en else "days") for d in REVISION_OFFSETS_DAYS),
        "- "
        + ("তারিখ: " if not en else "Dates: ")
        + ", ".join(revision_dates)
        + (" (routine-এ আসবে)" if not en else " (in your routine)"),
    ]
    lines += ["", "<details>", "<summary>" + ("Answers" if en else "উত্তর") + "</summary>", ""]
    lines += [f"{i}. {a}" for i, (_q, a) in enumerate(checks[:5], 1)]
    lines += [
        "",
        "</details>",
        "",
        "---",
        "*"
        + (
            "Pre-made topper note · 0 AI tokens to read · "
            "edit/personal layer is separate and capped"
            if en
            else "আগে থেকে বানানো topper note · পড়তে ০ AI token · edit/personal layer আলাদা, capped"
        )
        + "*",
    ]
    return "\n".join(lines) + "\n"


def todays_part_notes(
    tasks: list[dict[str, Any]], class_level: int | None, locale: str = "bn", limit: int = 3
) -> list[dict[str, Any]]:
    """Today's routine tasks -> their part notes (routine = notes match)."""
    out: list[Any] = []
    seen: set[Any] = set()
    for task in tasks:
        if len(out) >= limit:
            break
        part = None
        if task.get("part_id"):
            part = part_by_id(str(task["part_id"]))
        if part is None:
            part = match_part_for_topic(
                {
                    "id": task.get("topic_id"),
                    "title": task.get("title"),
                    "subject": task.get("subject"),
                    "subject_slug": task.get("subject_slug"),
                    "chapter_number": task.get("chapter_number"),
                },
                class_level,
            )
        chapter_key = (part["subject"], part["chapter"]) if part else None
        if part is None or part["part_id"] in seen or chapter_key in seen:
            continue
        seen.add(part["part_id"])
        seen.add(chapter_key)
        out.append(
            {
                **part,
                "markdown": render_topper_note(part, locale),
                "task_title": task.get("title"),
                "task_kind": task.get("kind"),
                "task_minutes": task.get("minutes"),
                "task_reason": task.get("reason"),
            }
        )
    return out


# ---------------------------------------------------------------------------
# Per-student part progress (ai_adjustments, no migration, demo no-write)
# ---------------------------------------------------------------------------
async def _settings(db: AsyncSession, student_id: uuid.UUID, create: bool = False) -> Any:
    from core.planner.models import StudentStudySettings

    row = (
        await db.execute(
            select(StudentStudySettings).where(StudentStudySettings.student_id == student_id)
        )
    ).scalar_one_or_none()
    if row is None and create:
        row = StudentStudySettings(student_id=student_id)
        db.add(row)
        await db.flush()
    return row


def part_progress(row: Any) -> dict[str, Any]:
    if row is None:
        return {}
    return dict((row.ai_adjustments or {}).get(STATE_KEY) or {})


def apply_part_progress(
    progress: dict[str, Any], part_id: str, action: str, today: date, score: float | None = None
) -> dict[str, Any]:
    """studied -> done + revision dates; revision -> advance ladder."""
    progress = dict(progress)
    entry = dict(progress.get(part_id) or {})
    if action == "studied":
        entry.update(
            {
                "status": "done",
                "last_studied": today.isoformat(),
                "revision_step": 0,
                "revision_dates": [
                    (today + timedelta(days=d)).isoformat() for d in REVISION_OFFSETS_DAYS
                ],
                "revision_due": (today + timedelta(days=REVISION_OFFSETS_DAYS[0])).isoformat(),
            }
        )
    elif action == "revision":
        step = int(entry.get("revision_step") or 0) + 1
        entry["revision_step"] = step
        offset = REVISION_OFFSETS_DAYS[min(step, len(REVISION_OFFSETS_DAYS) - 1)]
        entry["revision_due"] = (today + timedelta(days=offset)).isoformat()
        entry["last_revision"] = today.isoformat()
    if score is not None:
        old = entry.get("score")
        entry["score"] = round(score if old is None else 0.7 * float(old) + 0.3 * score, 1)
        entry["answered"] = int(entry.get("answered") or 0) + 1
    progress[part_id] = entry
    return progress


# ---------------------------------------------------------------------------
# API
# ---------------------------------------------------------------------------
@router.get("/topper-parts/meta", response_model=dict[str, Any])
async def topper_meta(
    current_user: Annotated[User, Depends(get_current_user)],
) -> dict[str, Any]:
    counts = await run_in_threadpool(counts_by_class_subject)
    return {
        "counts": counts,
        "total_parts": sum(v["parts"] for v in counts.values()),
        "total_notes": sum(v["notes"] for v in counts.values()),
        "subject_profiles": SUBJECT_PROFILES,
        "default_profile": DEFAULT_PROFILE,
        "revision_offsets_days": list(REVISION_OFFSETS_DAYS),
        "ai_tokens_to_read": 0,
        "is_demo_sample": bool(getattr(current_user, "is_demo", False)),
    }


def filter_parts(
    parts: list[dict[str, Any]],
    subject: str | None = None,
    chapter: str | None = None,
    q: str | None = None,
) -> list[dict[str, Any]]:
    """Subject/chapter/search filter over one class's parts.

    Search tokens must all appear in title/chapter/subject/book/
    broad points, so Islam/ICT parts are reachable without paging
    through the first 50 (audit 2026-12-26: 460 parts, UI capped).
    """
    out = parts
    if subject:
        want = subject_slug(subject)
        out = [
            p
            for p in out
            if (slug := subject_slug(p.get("subject")))
            and (slug == want or slug.startswith(want + "_") or want.startswith(slug + "_"))
        ]
    if chapter:
        needle = chapter.lower()
        out = [p for p in out if needle in str(p.get("chapter") or "").lower()]
    tokens = " ".join(str(q or "").lower().split()).split()
    if tokens:

        def haystack(p: dict[str, Any]) -> str:
            points = " ".join(str(b or "") for b in p.get("broad_points") or [])
            return (
                " ".join(
                    str(p.get(k) or "").lower()
                    for k in ("title", "chapter", "subject", "book_name")
                )
                + " "
                + points.lower()
            )

        out = [p for p in out if all(t in haystack(p) for t in tokens)]
    return out


@router.get("/topper-parts", response_model=dict[str, Any])
async def list_parts(
    current_user: Annotated[User, Depends(get_current_user)],
    class_level: int = Query(..., ge=6, le=13),
    subject: str | None = None,
    chapter: str | None = None,
    q: str | None = None,
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    db: Annotated[AsyncSession, Depends(get_db_session)] = cast(Any, None),
) -> dict[str, Any]:
    # One full-class build: subject facets for the filter dropdown
    # plus the filtered page, so every part is reachable by filter,
    # search or pagination instead of only the first 50.
    all_parts = await run_in_threadpool(build_parts, class_level)
    by_subject: dict[str, int] = {}
    for p in all_parts:
        by_subject[str(p["subject"])] = by_subject.get(str(p["subject"]), 0) + 1
    subjects = [{"subject": slug, "count": count} for slug, count in sorted(by_subject.items())]
    parts = filter_parts(all_parts, subject=subject, chapter=chapter, q=q)
    progress: dict[str, Any] = {}
    if db is not None and not getattr(current_user, "is_demo", False):
        progress = part_progress(await _settings(db, current_user.id))
    items = [{**p, "progress": progress.get(p["part_id"])} for p in parts[offset : offset + limit]]
    return {
        "total": len(parts),
        "items": items,
        "limit": limit,
        "offset": offset,
        "class_level": class_level,
        "subjects": subjects,
        "class_total": len(all_parts),
    }


@router.get("/topper-parts/{part_id}", response_model=dict[str, Any])
async def get_part(
    part_id: str,
    current_user: Annotated[User, Depends(get_current_user)],
    locale: str = Query("bn", pattern="^(bn|en)$"),
) -> dict[str, Any]:
    part = await run_in_threadpool(part_by_id, part_id)
    if part is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "TOPPER_PART_NOT_FOUND", "message": "Topper part not found."},
        )
    markdown = await run_in_threadpool(render_topper_note, part, locale)
    return {
        **part,
        "markdown": markdown,
        "ai_tokens": 0,
        "is_demo_sample": bool(getattr(current_user, "is_demo", False)),
    }


class PartActionIn(BaseModel):
    action: Literal["studied", "revision"] = "studied"
    score: float | None = Field(default=None, ge=0, le=100)


@router.post("/topper-parts/{part_id}/progress", response_model=dict[str, Any])
async def post_part_progress(
    part_id: str,
    payload: PartActionIn,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    part = await run_in_threadpool(part_by_id, part_id)
    if part is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "TOPPER_PART_NOT_FOUND", "message": "Topper part not found."},
        )
    today = datetime.now(ZoneInfo("Asia/Dhaka")).date()
    if getattr(current_user, "is_demo", False):
        progress = apply_part_progress({}, part_id, payload.action, today, payload.score)
        return {
            "part_id": part_id,
            "progress": progress[part_id],
            "stored": False,
            "is_demo_sample": True,
        }
    row = await _settings(db, current_user.id, create=True)
    progress = apply_part_progress(
        part_progress(row), part_id, payload.action, today, payload.score
    )
    adjustments = dict(row.ai_adjustments or {})
    adjustments[STATE_KEY] = progress
    row.ai_adjustments = adjustments
    await db.commit()
    return {
        "part_id": part_id,
        "progress": progress[part_id],
        "stored": True,
        "is_demo_sample": False,
    }
