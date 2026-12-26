"""Buddy intent routing + textbook heading/definition index.

User correction (2026-12-23): a general concept question with no
chapter/page/book reference ("explain the formula of coulomb") must
NOT be forced through textbook retrieval first and then apologised
for. It gets a direct, well-structured explanation; the textbook is
only cited when a heading/topic match is genuinely strong.

Routing:
- textbook_explicit: page/chapter/exercise/question/book reference
  -> strict textbook retrieval (existing flow).
- concept_general: definition/formula/types/what-is/explain with no
  book reference -> direct explanation, optionally enriched by a
  strong heading-index match (class/subject/chapter/page).
- textbook_topic: everything else -> existing flow.

Heading index dataset: core/chat/data/heading_index.json.gz.b64,
generated deterministically from graph v11 by
scripts/build_heading_index.py (4,787 heading groups, 71 books,
definition/formula/types/example/exercise kinds, page ranges).
Regenerate it whenever the graph's printed pages change: the v6
index kept pre-offset-fix pages (Newton's third law cited p.89
instead of the corrected p.85).

Graph v12 adds English-version (EV) books. Entries carry a
language ("lang", heading-v4 data); the shipped v11 data has no
lang field, so language is derived from the book_key (_ev -> en,
English subjects -> en, else bn) and filtering falls back to the
language that exists in the subject pool -- an English Newton ask
on v11 data still cites the BV Physics heading.
"""

from __future__ import annotations

import base64
import gzip
import json
import logging
import re
from pathlib import Path
from typing import Any, cast

logger = logging.getLogger(__name__)

_DATA = Path(__file__).resolve().parent / "data" / "heading_index.json.gz.b64"
_CACHE: dict[str, Any] = {}

# English/Banglish concept words -> Bangla textbook terms, so a
# Latin-script question can find the Bangla heading/page.
ALIASES: dict[str, list[str]] = {
    "coulomb": ["কুলম্ব", "কুলম্বের"],
    "newton": ["নিউটন", "নিউটনের"],
    "newtons": ["নিউটন", "নিউটনের"],
    "first": ["প্রথম"],
    "second": ["দ্বিতীয়"],
    "third": ["তৃতীয়"],
    "motion": ["গতি"],
    "inertia": ["জড়তা"],
    "momentum": ["ভরবেগ"],
    "photosynthesis": ["সালোকসংশ্লেষণ"],
    "pythagoras": ["পিথাগোরাস", "পিথাগোরাসের"],
    "gravity": ["মহাকর্ষ", "অভিকর্ষ"],
    "gravitation": ["মহাকর্ষ"],
    "velocity": ["বেগ"],
    "acceleration": ["ত্বরণ"],
    "force": ["বল"],
    "energy": ["শক্তি"],
    "power": ["ক্ষমতা"],
    "pressure": ["চাপ"],
    "density": ["ঘনত্ব"],
    "friction": ["ঘর্ষণ"],
    "electricity": ["বিদ্যুৎ", "তড়িৎ"],
    "current": ["তড়িৎপ্রবাহ", "বিদ্যুৎপ্রবাহ"],
    "voltage": ["বিভব"],
    "resistance": ["রোধ"],
    "ohm": ["ওহম"],
    "atom": ["পরমাণু"],
    "molecule": ["অণু"],
    "cell": ["কোষ"],
    "mitochondria": ["মাইটোকন্ড্রিয়া"],
    "diffusion": ["ব্যাপন"],
    "osmosis": ["অভিস্রবণ"],
    "ecosystem": ["বাস্তুতন্ত্র"],
    "triangle": ["ত্রিভুজ"],
    "circle": ["বৃত্ত"],
    "algebra": ["বীজগণিত"],
    "geometry": ["জ্যামিতি"],
    "trigonometry": ["ত্রিকোণমিতি"],
    "percentage": ["শতকরা"],
    "ratio": ["অনুপাত"],
    "fraction": ["ভগ্নাংশ"],
    "set": ["সেট"],
    "function": ["ফাংশন"],
    "logarithm": ["লগারিদম"],
    "acid": ["অম্ল", "এসিড"],
    "base": ["ক্ষার"],
    "salt": ["লবণ"],
    "newtoner": ["নিউটনের"],
    "prothom": ["প্রথম"],
    "dwitiyo": ["দ্বিতীয়"],
    "tritiyo": ["তৃতীয়"],
    "sutro": ["সূত্র"],
    "saloksongshleshon": ["সালোকসংশ্লেষণ"],
    "kulomb": ["কুলম্ব", "কুলম্বের"],
    "pithagoras": ["পিথাগোরাস"],
    "mohakorsho": ["মহাকর্ষ"],
    "torit": ["তড়িৎ"],
    "bidyut": ["বিদ্যুৎ"],
    "kos": ["কোষ"],
    "poromanu": ["পরমাণু"],
}

_EXPLICIT_RE = re.compile(
    r"\b(?:page|pages|chapter|chap|unit|lesson|exercise|question\s*(?:no|number)?\s*\d|"
    r"textbook|book|boi|pristha|oddhay|onushiloni|from\s+the\s+book|in\s+the\s+book)\b"
    r"|পৃষ্ঠা|অধ্যায়|অধ্যায়|অনুশীলনী|পাঠ্যবই|বইয়ে|বইয়ে|বইতে|বইয়ের|বইয়ের|বই\s*থেকে"
    r"|\b\d+\.\d+\s*(?:er|no|question|exercise)?\b.*\b(?:no|question|exercise)\b",
    re.I,
)
_CONCEPT_RE = re.compile(
    r"\b(?:what\s+is|what\s+are|define|definition|formula|explain|describe|types?\s+of|"
    r"difference\s+between|why|how\s+does|how\s+do|meaning\s+of|law\s+of|theorem|"
    r"principle|concept|rule\s+of|derive|derivation)\b"
    r"|কাকে\s*বলে|সংজ্ঞা|সূত্র|ব্যাখ্যা|বুঝিয়ে|বুঝিয়ে|প্রকারভেদ|পার্থক্য|কীভাবে|কিভাবে|কেন"
    r"|\b(?:ki|kake\s+bole|sutro|bekkha|bujhao|bujiye|prokar|parthokko|keno|kivabe)\b",
    re.I,
)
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
    "formula",
    "types",
    "type",
    "describe",
    "tell",
    "can",
    "you",
    "how",
    "why",
    "ki",
    "er",
    "ta",
    "kore",
    "dao",
    "bolo",
    "কী",
    "কি",
    "এর",
    "টা",
    "বলো",
    "দাও",
    "করে",
}


# Instruction/filler words a student adds around the concept ("with a
# simple example", "I am class 9", "আমি নবম শ্রেণির ছাত্র"). They must not
# dilute heading-match coverage: live 2026-12-25, "Explain Newton's
# third law of motion with a simple example. I am class 9." scored the
# exact Class 9 Physics Ch.3 p.85 heading at 28.5 but coverage was
# 0.38, so Buddy answered with no citation.
_COVERAGE_FILLER = {
    "with",
    "and",
    "for",
    "simple",
    "simply",
    "example",
    "examples",
    "class",
    "student",
    "please",
    "give",
    "show",
    "using",
    "use",
    "আমি",
    "আমার",
    "ছাত্র",
    "ছাত্রী",
    "শ্রেণির",
    "শ্রেণীতে",
    "নবম",
    "দশম",
    "একটা",
    "একটি",
    "সহজ",
    "উদাহরণ",
    "দিয়ে",
    "দিয়ে",
}


def classify_buddy_query(content: str, intent: Any = None) -> str:
    """Route a Buddy question: textbook_explicit | concept_general | textbook_topic."""
    text = (content or "").strip()
    if "Please explain this quiz question" in text or "এই কুইজ প্রশ্নটি" in text:
        # Quiz Ask-AI handoff: explain the question itself. Its
        # subject/chapter/options must not trigger textbook retrieval
        # or irrelevant citation chips.
        return "concept_general"
    # Strip UI prefixes like [বিষয় / Subject: Physics] and length clauses.
    text = re.sub(r"^\s*\[[^\]]*\]\s*", " ", text)
    if intent is not None and (
        getattr(intent, "chapter", None)
        or getattr(intent, "exercise_label", None)
        or getattr(intent, "question_no", None)
        or getattr(intent, "subsection", None)
    ):
        return "textbook_explicit"
    if _EXPLICIT_RE.search(text):
        return "textbook_explicit"
    if _CONCEPT_RE.search(text):
        return "concept_general"
    return "textbook_topic"


def _tokens(text: str) -> list[str]:
    toks = re.findall(r"[0-9a-z\u0980-\u09ff]+", (text or "").lower())
    out: list[str] = []
    for t in toks:
        if t in _STOP or len(t) < 3:
            continue
        out.append(t)
        out.extend(ALIASES.get(t, []))
    return out


def _stem(token: str) -> str:
    # Bangla possessive/plural suffixes: কুলম্বের -> কুলম্ব
    for suf in ("দের", "গুলো", "গুলা", "এর", "ের", "কে", "তে", "র"):
        if token.endswith(suf) and len(token) - len(suf) >= 3:
            return token[: -len(suf)]
    return token


def load_index() -> dict[str, Any]:
    try:
        from core.common.memory import idle_ttl, schedule_idle_unload

        schedule_idle_unload(
            "heading-index",
            idle_ttl("HEADING_INDEX_IDLE_SECONDS", 900),
            lambda: _CACHE.pop("data", None),
        )
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)
    if "data" not in _CACHE:
        try:
            raw = gzip.decompress(base64.b64decode(_DATA.read_text(encoding="utf-8")))
            _CACHE["data"] = json.loads(raw)
        except Exception:
            logger.exception("heading index failed to load")
            _CACHE["data"] = {"meta": {}, "entries": []}
    return cast(dict[str, Any], _CACHE["data"])


def index_meta() -> dict[str, Any]:
    return cast(dict[str, Any], load_index().get("meta", {}))


def entry_language(entry: dict[str, Any]) -> str:
    """Heading entry book language: lang field (heading-v4 data),
    else _ev book_key, else English subject -> en, else bn."""
    v = str(entry.get("lang") or entry.get("language") or "").strip().lower()
    if v in ("en", "english", "ev"):
        return "en"
    if v in ("bn", "bangla", "bengali", "bv"):
        return "bn"
    if re.search(r"(?:^|_)ev(?:_|$)", str(entry.get("bk") or "").lower()):
        return "en"
    if str(entry.get("s") or "").lower() in ("english", "english_grammar"):
        return "en"
    return "bn"


def _effective_language(
    language: str | None, subject: str | None, entries: list[dict[str, Any]]
) -> str | None:
    """Hard-filter language within the subject pool, with
    pool-existence fallback. No subject -> no filter: there is no
    pool to judge existence against, and an English concept ask
    must still find the BV heading on v11 data."""
    v = str(language or "").strip().lower()
    requested = (
        "en"
        if v in ("en", "english", "ev")
        else "bn"
        if v in ("bn", "bangla", "bengali", "bv", "banglish")
        else None
    )
    if not requested or not subject:
        return None
    pool = {entry_language(e) for e in entries if e.get("s") == subject}
    if requested in pool:
        return requested
    other = "bn" if requested == "en" else "en"
    return other if other in pool else None


def search_headings(
    query: str,
    class_level: int | None = None,
    subject: str | None = None,
    limit: int = 3,
    language: str | None = None,
) -> list[dict[str, Any]]:
    """Find heading/page matches for a concept. Class/subject boost,
    never hard-filter: Coulomb lives in Class 9 Physics even when a
    Class 8 student asks, and the page data should still be found.
    Book language hard-filters within the subject pool when a
    subject is known, with pool-existence fallback (v11 BV-only
    Physics + English ask still finds the BV heading)."""
    qtokens = _tokens(query)
    if not qtokens:
        return []
    _orig = [
        t
        for t in re.findall(r"[0-9a-z\u0980-\u09ff]+", (query or "").lower())
        if t not in _STOP and t not in _COVERAGE_FILLER and len(t) >= 3
    ]
    _entries = load_index().get("entries", [])
    _lang = _effective_language(language, subject, _entries)
    scored: list[tuple[float, dict[str, Any]]] = []
    for e in _entries:
        if _lang and entry_language(e) != _lang:
            continue
        heading = str(e.get("h", ""))
        chapter = str(e.get("ct", ""))
        kw = [str(k) for k in e.get("kw", [])]
        kw_stems = {_stem(k.lower()) for k in kw}
        score = 0.0
        _matched_orig: set[str] = set()
        for _o in _orig:
            _variants = [_o] + ALIASES.get(_o, [])
            if any(
                v.lower() in heading.lower()
                or v.lower() in chapter.lower()
                or _stem(v.lower()) in kw_stems
                for v in _variants
            ):
                _matched_orig.add(_o)
        for t in qtokens:
            tl = t.lower()
            if tl and tl in heading.lower():
                score += 6.0
            if tl and tl in chapter.lower():
                score += 3.0
            if _stem(tl) in kw_stems:
                score += 4.0
        if score <= 0:
            continue
        kinds = e.get("k", [])
        if "formula" in kinds and re.search(r"formula|সূত্র|sutro", query, re.I):
            score += 2.0
        if "definition" in kinds and re.search(r"define|definition|সংজ্ঞা|কাকে বলে", query, re.I):
            score += 2.0
        if class_level and e.get("c") == class_level:
            score += 1.5
        elif class_level and e.get("c") and abs(int(e["c"]) - int(class_level)) == 1:
            score += 0.5
        if subject and e.get("s") == subject:
            score += 1.5
        _coverage = len(_matched_orig) / len(_orig) if _orig else 0.0
        scored.append(
            (score, {**e, "_coverage": round(_coverage, 2), "_matched": len(_matched_orig)})
        )
    scored.sort(key=lambda x: -x[0])
    out = []
    for score, e in scored[:limit]:
        # Cross-class matches are context only, never a citation/footer:
        # a Class 8 Coulomb ask must not end with an HSC/Class 12 (or
        # Class 9) textbook location presented as the student's book.
        _ec = e.get("c")
        _same_class = (
            not class_level
            or not _ec
            or int(_ec) == int(class_level)
            or {int(_ec), int(class_level)} <= {9, 10}
        )
        out.append(
            {
                **e,
                "score": round(score, 2),
                # p<=0 entries (HSC shard has no printed page) are
                # context only: never cite a page we do not know.
                # Strong: majority coverage, or a very high score with
                # at least two distinct concept words matched (natural
                # phrasing around a short heading, e.g. Newton's third
                # law of motion -> heading "নিউটনের" p.85).
                "strong": bool(
                    score >= 8.0
                    and (
                        e.get("_coverage", 0) > 0.5
                        or (
                            score >= 16.0
                            and e.get("_matched", 0) >= 2
                            and e.get("_coverage", 0) >= 0.25
                        )
                    )
                    and _same_class
                    and int(e.get("p") or 0) > 0
                ),
            }
        )
    return out


def heading_hint_text(matches: list[dict[str, Any]]) -> str:
    """Compact textbook-location hint for the concept prompt."""
    strong = [m for m in matches if m.get("strong")]
    if not strong:
        return ""
    parts = []
    # One location only, matching the single citation chip: a second
    # strong heading (e.g. general Science for Newton's laws) made
    # the model cite the wrong book/page.
    for m in strong[:1]:
        pages = f"p.{m['p']}" + (f"-{m['pe']}" if m.get("pe") and m["pe"] != m["p"] else "")
        parts.append(
            f"Class {m.get('c')} {m.get('b')} chapter {m.get('ch')} "
            f"({m.get('ct')}), heading '{m.get('h')}', {pages}"
        )
    return "; ".join(parts)


def chapter_hint(
    class_level: int | None,
    subject: str | None,
    chapter: Any,
    language: str | None = None,
) -> str:
    """Chapter title/headings/pages from the index for explicit asks
    whose exact exercise/page retrieval was weak, so the fallback
    never guesses the wrong chapter topic."""
    if not chapter:
        return ""
    rows = [
        e
        for e in load_index().get("entries", [])
        if str(e.get("ch")) == str(chapter)
        and (
            not class_level
            or e.get("c") == class_level
            or (class_level in (9, 10) and e.get("c") == 9)
        )
        and (not subject or e.get("s") == subject)
    ]
    if not rows:
        return ""
    # Same language rule as search_headings: filter when the
    # chapter pool has the requested language, else fall back to
    # the language that exists (v11 BV-only data keeps working).
    _lang = _effective_language(language, subject, rows)
    if _lang:
        _filtered = [e for e in rows if entry_language(e) == _lang]
        if _filtered:
            rows = _filtered
    rows.sort(key=lambda e: e.get("p") or 0)
    first = rows[0]
    heads = ", ".join(dict.fromkeys(str(e.get("h")) for e in rows[:4]))
    return (
        f"Class {first.get('c')} {first.get('b')} chapter {chapter} is "
        f"'{first.get('ct')}' (headings: {heads}; pages {first.get('p')}-{rows[-1].get('pe')})"
    )
