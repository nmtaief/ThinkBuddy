"""Video-derived teaching hints (own words, provenance kept).

Collected 2026-12-23 from public YouTube/Facebook educational
videos, Class 6-Admission: phase 1+2, 367 videos/posts checked,
55 descriptions opened, caption routes tested, 0 usable transcripts
(1 raw garbled ASR excluded).
Dataset stores only pedagogy synthesis (approach, common mistakes,
shortcut, example type, emphasis, part-size hint) plus source
title/channel/URL provenance. No verbatim transcript, no teacher
wording. Sharded by level, lazy-loaded, idle-unloaded (RAM-safe).
"""

from __future__ import annotations

import json
import logging
import re
from functools import partial
from pathlib import Path
from typing import Any, cast

logger = logging.getLogger(__name__)
_DIR = Path(__file__).resolve().parent / "data" / "video_hints"
_CACHE: dict[str, Any] = {}
_SHARDS = ("junior", "ssc", "language", "hsc")
_SUBJECT_ALIASES = {
    "general_math": "math",
    "mathematics": "math",
    "higher_mathematics": "higher_math",
    "bangladesh_and_global_studies": "bgs",
    "general_knowledge": "gk",
    "information_and_communication_technology": "ict",
}


def _load(shard: str) -> list[dict[str, Any]]:
    try:
        from core.common.memory import idle_ttl, schedule_idle_unload

        schedule_idle_unload(
            f"video-hints-{shard}",
            idle_ttl("VIDEO_HINTS_IDLE_SECONDS", 900),
            partial(_CACHE.pop, shard, None),
        )
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)
    if shard not in _CACHE:
        try:
            _CACHE[shard] = json.loads((_DIR / f"{shard}.json").read_text(encoding="utf-8"))[
                "entries"
            ]
        except Exception:
            logger.exception("video hints shard %s failed", shard)
            _CACHE[shard] = []
    return cast(list[dict[str, Any]], _CACHE[shard])


def _shards_for(class_level: int | None) -> tuple[str, ...]:
    if class_level is None:
        return _SHARDS
    if class_level <= 8:
        return ("junior", "language")
    if class_level <= 10:
        return ("ssc", "language", "junior")
    return ("hsc", "language")


def meta() -> dict[str, Any]:
    try:
        return cast(
            dict[str, Any], json.loads((_DIR / "manifest.json").read_text(encoding="utf-8"))
        )
    except Exception:
        return {}


def search_video_hints(
    query: str, class_level: int | None = None, subject: str | None = None, limit: int = 2
) -> list[dict[str, Any]]:
    """Match teaching hints by keyword/class/subject. Boost, never
    hard-filter on class (a Class 8 student may need SSC hint)."""
    toks = [t for t in re.findall(r"[0-9a-z\u0980-\u09ff]+", (query or "").lower()) if len(t) >= 3]
    subj = _SUBJECT_ALIASES.get(
        (subject or "").lower().replace(" ", "_"), (subject or "").lower().replace(" ", "_")
    )
    scored: list[tuple[float, dict[str, Any]]] = []
    for shard in _shards_for(class_level):
        for e in _load(shard):
            kw = [str(k).lower() for k in e.get("keywords", [])]
            chapter = str(e.get("chapter", "")).lower()
            score = 0.0
            for t in toks:
                if t in kw:
                    score += 4.0
                elif t in chapter:
                    score += 2.0
            if subj and e.get("subject") == subj:
                score += 3.0
            if class_level and class_level in e.get("classes", []):
                score += 2.0
            if score >= 4.0:
                scored.append((score, e))
    scored.sort(key=lambda x: -x[0])
    seen, out = set(), []
    for _s, e in scored:
        if e["id"] in seen:
            continue
        seen.add(e["id"])
        out.append(e)
        if len(out) >= limit:
            break
    return out


def video_hint_text(query: str, class_level: int | None = None, subject: str | None = None) -> str:
    """Compact prompt context. Own-words pedagogy only; Buddy must
    not quote or attribute to a video/teacher."""
    rows = search_video_hints(query, class_level, subject)
    if not rows:
        return ""
    parts = []
    for e in rows:
        parts.append(
            f"Teaching approach that works for {e['chapter']}: "
            f"{e['approach']}. Common mistake to warn about: "
            f"{e['mistakes']}. Shortcut (after method, with "
            f"conditions): {e['shortcut']}. Example type: "
            f"{e['example_type']}."
        )
    return "\nPedagogy hints (apply silently, never mention videos/teachers/sources): " + " ".join(
        parts
    )
