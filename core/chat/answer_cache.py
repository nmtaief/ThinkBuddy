"""Buddy answer cache: reuse one student's answer for the same question.

Safe rules (user-approved design):
- Key = normalized question + class + subject + language/register +
  answer length + intent (concept/textbook) + graph/textbook version.
- Exact normalized match first; near-duplicate only at high token
  Jaccard with identical numbers and identical named entities, so a
  changed number can never hit another question's answer.
- Never cached: personal data/names, homework uploads or document
  context, context-dependent follow-ups ("bujhlam na", "in bangla"
  alone), student-specific routine/weakness/marks, errors, refusals,
  not-found/low-confidence answers.
- Redis primary (TTL), in-memory fallback when Redis is down.
  Stats (hit/miss/store, saved tokens/cost) in a Redis hash with an
  in-memory mirror; admin can read stats and purge/invalidate.
- Cached answers are labelled internally only (meta/cache fields);
  students see the normal answer with its citations.
"""

from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import time
import unicodedata
from typing import Any

logger = logging.getLogger(__name__)

# Bump whenever graph/heading pages change: cached answers carry
# citations, so a stale version keeps serving wrong pages for the
# full TTL (Newton third law p.89 from the v6 heading index).
# v3: the ordinal follow-up rewrite turned "Newton's third law"
# into a math exercise query, so v2 cached citation-less answers
# for ordinal concept questions; expire them with the rewrite fix.
# graph-v12 adds English-version (EV) books + language hard filter;
# heading-v4 carries a per-entry language. Bump expires BV-only
# cached citations before EV answers can be served from them.
GRAPH_VERSION = os.getenv("GRAPH_KB_VERSION", "graph-v12+heading-v4")
TTL_SECONDS = int(os.getenv("BUDDY_CACHE_TTL_SECONDS", str(30 * 86400)))
NEAR_DUP_JACCARD = 0.88
MAX_INDEX_SCAN = 400
# DeepSeek rates used by admin analytics (USD per 1M tokens).
_RATE_IN = 0.15 / 1_000_000.0
_RATE_OUT = 0.60 / 1_000_000.0
_BDT_PER_USD = 122.0

_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_STOP = {
    "what",
    "is",
    "are",
    "the",
    "a",
    "an",
    "of",
    "me",
    "please",
    "explain",
    "define",
    "definition",
    "tell",
    "can",
    "you",
    "could",
    "would",
    "how",
    "ki",
    "er",
    "ta",
    "kore",
    "dao",
    "bolo",
    "bujhao",
    "bujiye",
    "কী",
    "কি",
    "এর",
    "টা",
    "বলো",
    "দাও",
    "করে",
    "বুঝিয়ে",
    "বুঝিয়ে",
}
# Anything personal / student-specific / context-bound: never cache.
_PERSONAL_RE = re.compile(
    r"[\w.+-]+@[\w-]+\.[\w.]+|\b01[3-9]\d{8}\b|\b\d{11,}\b"
    r"|\bmy name\b|\bamar nam\b|আমার নাম|\bami\s+[A-Z][a-z]+\b"
    r"|\bmy (?:marks?|score|result|routine|weakness|homework|school|class teacher)\b"
    r"|আমার (?:নম্বর|রেজাল্ট|রুটিন|দুর্বলতা|হোমওয়ার্ক|বাড়ির কাজ|স্কুল)"
    r"|\bhomework\b|বাড়ির কাজ|হোমওয়ার্ক|\bupload(?:ed)?\b|ছবিতে|photo te|picture e"
    r"|\bmy weak|\bweak topic|\bamar durbol",
    re.I,
)
_CONTEXT_RE = re.compile(
    r"^\s*(?:eta|ita|this|that|it|er|এর|এটা|এটার|ওটা)\b"
    r"|\bprevious (?:answer|question)\b|আগের (?:উত্তর|প্রশ্ন)"
    r"|\bbujhlam na\b|\bbujhi (?:nai|ni)\b|বুঝলাম না|বুঝতে পারলাম না"
    r"|\baro sohoj\b|\bsohoj kore\b|আরো সহজ|সহজ করে"
    r"|did ?n'?t understand|do ?n'?t understand|\bnot clear\b"
    r"|explain (?:it )?(?:simpler|more simply|easier)"
    r"|^\s*(?:in\s+)?(?:bangla|english|banglish)\s*$",
    re.I,
)
_REFUSAL_MARKERS = (
    "not from your textbook",
    "পাঠ্যবইয়ে এটি স্পষ্টভাবে পাওয়া যায়নি",
    "couldn't find",
    "could not find",
    "খুঁজে পাওয়া যায়নি",
    "server is",
    "একটু সমস্যা হয়েছে",
    "cannot provide",
    "পারব না",
)

# In-memory fallback + stats mirror (per process).
_MEM: dict[str, dict[str, Any]] = {}
_MEM_STATS: dict[str, float] = {
    "hits": 0,
    "misses": 0,
    "stores": 0,
    "near_hits": 0,
    "saved_tokens_in": 0,
    "saved_tokens_out": 0,
}


def normalize_question(text: str) -> str:
    """Canonical form for keying: script/digit/punctuation-insensitive."""
    t = unicodedata.normalize("NFKC", text or "")
    t = re.sub(r"^\s*\[[^\]]*\]\s*", " ", t)  # UI subject prefix
    t = re.sub(
        r"\(\s*(?:Please answer (?:briefly|in detail)"
        r"|সংক্ষেপে উত্তর দাও|বিস্তারিতভাবে ধাপে ধাপে বুঝিয়ে উত্তর দাও)[^)]*\)",
        " ",
        t,
        flags=re.I,
    )
    t = t.translate(_BN_DIGITS).lower()
    t = re.sub(r"[^\w\s\u0980-\u09ff./%+-]", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def _tokens(norm: str) -> set[str]:
    return {
        w for w in re.findall(r"[0-9a-z\u0980-\u09ff]+", norm) if w not in _STOP and len(w) >= 2
    }


def _numbers(norm: str) -> list[str]:
    return sorted(re.findall(r"\d+(?:\.\d+)?", norm))


def _entities(original: str) -> list[str]:
    # Capitalized names / quoted terms must match for a near-duplicate hit.
    ents = re.findall(r"\b[A-Z][a-z]{2,}\b", original or "")
    ents += re.findall(r"[\"'‘’]([^\"'‘’]{2,40})[\"'‘’]", original or "")
    return sorted({e.lower() for e in ents})


def is_cacheable_question(
    content: str, *, is_followup: bool = False, has_document: bool = False, has_image: bool = False
) -> bool:
    if is_followup or has_document or has_image:
        return False
    text = (content or "").strip()
    if len(text) < 12 or len(text) > 1200:
        return False
    if _PERSONAL_RE.search(text) or _CONTEXT_RE.search(text):
        return False
    toks = _tokens(normalize_question(text))
    return len(toks) >= 2 or (len(toks) == 1 and len(next(iter(toks))) >= 4)


def answer_is_cacheable(answer: str, confidence: float) -> bool:
    text = (answer or "").strip()
    if len(text) < 80 or confidence < 0.45:
        return False
    low = text.lower()
    return not any(m.lower() in low for m in _REFUSAL_MARKERS)


def _norm_medium(value: Any, language: str) -> str:
    v = str(value or "").strip().lower()
    if v in ("en", "english", "ev", "english_version", "english version"):
        return "en"
    if v in ("bn", "bangla", "bengali", "bv", "bangla_version", "bangla version", "banglish"):
        return "bn"
    # No medium given: derive from answer language so BV and EV
    # answers never share a cache entry by default.
    return "en" if str(language or "").lower() == "en" else "bn"


def make_scope(
    *,
    class_level: Any,
    subject: Any,
    language: str,
    register: str,
    length: str,
    intent: str,
    medium: Any = None,
) -> dict[str, Any]:
    return {
        "class": int(class_level) if str(class_level or "").isdigit() else None,
        "subject": (str(subject).strip().lower() if subject else "auto"),
        "language": language or "bn",
        "medium": _norm_medium(medium, language),
        "register": register or "friendly",
        "length": length or "standard",
        "intent": intent or "textbook_topic",
        "graph": GRAPH_VERSION,
    }


def _scope_hash(scope: dict[str, Any]) -> str:
    raw = json.dumps(scope, sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(raw.encode()).hexdigest()[:24]


def _q_hash(norm: str) -> str:
    return hashlib.sha256(norm.encode()).hexdigest()[:32]


def _redis() -> Any:
    if os.getenv("BUDDY_CACHE_REDIS", "1") == "0":
        raise RuntimeError("answer cache redis disabled")
    from core.common.redis import get_redis_client

    return get_redis_client()


async def _bump(field: str, amount: float = 1) -> None:
    _MEM_STATS[field] = _MEM_STATS.get(field, 0) + amount
    try:
        await _redis().hincrbyfloat("buddy:ans:stats", field, amount)
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)


async def lookup(scope: dict[str, Any], content: str) -> dict[str, Any] | None:
    """Exact hit, else safe near-duplicate hit, else None. Counts stats."""
    norm = normalize_question(content)
    sh, qh = _scope_hash(scope), _q_hash(norm)
    key = f"buddy:ans:v1:{sh}:{qh}"
    entry = None
    try:
        raw = await _redis().get(key)
        entry = json.loads(raw) if raw else None
    except Exception:
        entry = _MEM.get(key)
    if entry:
        await _bump("hits")
        await _bump("saved_tokens_in", float(entry.get("tokens_in") or 0))
        await _bump("saved_tokens_out", float(entry.get("tokens_out") or 0))
        return {**entry, "cache": "exact"}

    # Near-duplicate scan within the same scope only.
    toks, nums, ents = _tokens(norm), _numbers(norm), _entities(content)
    candidates: list[dict[str, Any]] = []
    try:
        members = list(await _redis().smembers(f"buddy:ans:idx:v1:{sh}"))[:MAX_INDEX_SCAN]
        if members:
            raws = await _redis().mget([f"buddy:ans:v1:{sh}:{m}" for m in members])
            candidates = [json.loads(r) for r in raws if r]
    except Exception:
        candidates = [v for k, v in _MEM.items() if k.startswith(f"buddy:ans:v1:{sh}:")]
    best, best_score = None, 0.0
    for cand in candidates:
        if cand.get("numbers") != nums or cand.get("entities") != ents:
            continue  # changed number/entity: never a hit
        ctoks = set(cand.get("tokens") or [])
        if not ctoks or not toks:
            continue
        score = len(toks & ctoks) / len(toks | ctoks)
        if score > best_score:
            best, best_score = cand, score
    if best is not None and best_score >= NEAR_DUP_JACCARD:
        await _bump("hits")
        await _bump("near_hits")
        await _bump("saved_tokens_in", float(best.get("tokens_in") or 0))
        await _bump("saved_tokens_out", float(best.get("tokens_out") or 0))
        return {**best, "cache": "near", "similarity": round(best_score, 3)}
    await _bump("misses")
    return None


async def store(
    scope: dict[str, Any],
    content: str,
    *,
    answer: str,
    citations: list[dict[str, Any]],
    confidence: float,
    tokens_in: int,
    tokens_out: int,
) -> bool:
    if not answer_is_cacheable(answer, confidence):
        return False
    norm = normalize_question(content)
    sh, qh = _scope_hash(scope), _q_hash(norm)
    key = f"buddy:ans:v1:{sh}:{qh}"
    entry = {
        "question_norm": norm,
        "tokens": sorted(_tokens(norm)),
        "numbers": _numbers(norm),
        "entities": _entities(content),
        "answer": answer,
        "citations": citations,
        "confidence": confidence,
        "tokens_in": int(tokens_in),
        "tokens_out": int(tokens_out),
        "scope": scope,
        "created_at": int(time.time()),
    }
    _MEM[key] = entry
    try:
        r = _redis()
        await r.set(key, json.dumps(entry, ensure_ascii=False), ex=TTL_SECONDS)
        await r.sadd(f"buddy:ans:idx:v1:{sh}", qh)
        await r.expire(f"buddy:ans:idx:v1:{sh}", TTL_SECONDS)
    except Exception as exc:
        logger.debug("answer cache store redis failed: %s", exc)
    await _bump("stores")
    return True


async def stats() -> dict[str, Any]:
    data = dict(_MEM_STATS)
    try:
        raw = await _redis().hgetall("buddy:ans:stats")
        for k, v in (raw or {}).items():
            data[k] = float(v)
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)
    hits, misses = data.get("hits", 0), data.get("misses", 0)
    saved_usd = (
        data.get("saved_tokens_in", 0) * _RATE_IN + data.get("saved_tokens_out", 0) * _RATE_OUT
    )
    return {
        "hits": int(hits),
        "misses": int(misses),
        "near_hits": int(data.get("near_hits", 0)),
        "stores": int(data.get("stores", 0)),
        "hit_rate": round(hits / (hits + misses), 4) if hits + misses else None,
        "saved_tokens_in": int(data.get("saved_tokens_in", 0)),
        "saved_tokens_out": int(data.get("saved_tokens_out", 0)),
        "saved_tokens": int(data.get("saved_tokens_in", 0) + data.get("saved_tokens_out", 0)),
        "saved_cost_usd": round(saved_usd, 6),
        "saved_cost_bdt": round(saved_usd * _BDT_PER_USD, 2),
        "graph_version": GRAPH_VERSION,
        "ttl_seconds": TTL_SECONDS,
        "memory_entries": len(_MEM),
    }


async def purge() -> dict[str, Any]:
    """Admin invalidate: drop every cached Buddy answer + stats."""
    removed = len(_MEM)
    _MEM.clear()
    for k in _MEM_STATS:
        _MEM_STATS[k] = 0
    try:
        r = _redis()
        keys: list[str] = []
        async for k in r.scan_iter(match="buddy:ans:*", count=200):
            keys.append(k)
        if keys:
            await r.delete(*keys)
        removed = max(removed, len(keys))
    except Exception as exc:
        logger.debug("answer cache purge redis failed: %s", exc)
    return {"purged": True, "keys_removed": removed}
