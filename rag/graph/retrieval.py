"""Graph-only retrieval. The old vector RAG is removed.

Seeding is lexical BM25 over Chunk, Concept, Chapter, Topic, Example,
Exercise and Formula nodes in the graph store, then 1 to 2 hop expansion.
Relevance floor, class/subject/book/chapter scoping and citations are
enforced. answer_key and pdf_page_index never leave this module.
Empty graph returns an empty result, never a vector fallback.
"""

from __future__ import annotations

import bisect
import logging
import math
import os
import re
from array import array
from collections import Counter
from dataclasses import dataclass
from typing import Any, cast

from rag.graph.models import Node
from rag.graph.store import GraphStore

logger = logging.getLogger(__name__)

EXPANSION_EDGES = ["PREREQUISITE_OF", "RELATED_TO", "EXAMPLE_OF", "TESTED_BY", "PART_OF", "TEACHES"]
DEFAULT_RELEVANCE_FLOOR = 0.08
HOP_DECAY = {1: 0.85, 2: 0.65, 3: 0.5}
SEED_TYPES = {"Chunk", "Concept", "Chapter", "Topic", "Example", "Exercise", "Formula"}
RESULT_TYPES = {"Chunk", "Example", "Exercise"}
_TOKEN_RE = re.compile(r"[0-9a-zA-Z\u0980-\u09ff]+")
_STOP = {
    "what",
    "is",
    "a",
    "an",
    "the",
    "are",
    "tell",
    "me",
    "about",
    "can",
    "you",
    "explain",
    "how",
    "why",
    "which",
    "when",
    "where",
    "কী",
    "কি",
    "কেন",
    "কীভাবে",
    "বলো",
    "বলুন",
    # student filler (Banglish/English): carries no topic signal and
    # diluted chapter-name matches ("munafa chapter ta summary dao")
    "chapter",
    "summary",
    "dao",
    "den",
    "din",
    "bujhai",
    "bujhiye",
    "bujhao",
    "bolo",
    "bolen",
    "class",
    "sir",
    "madam",
    "please",
    "ta",
    "te",
    "er",
    "kore",
    "koro",
    "koren",
    "solve",
    "somadhan",
    "oddhay",
    "onushiloni",
    "question",
    "proshno",
    "boi",
    "ektu",
    "sarangsho",
    "overview",
    "kivabe",
    "keno",
    "ki",
}


_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_SUBJECT_WORDS = {
    "math": ("mathematics", "math", "gonit", "গণিত", "অঙ্ক", "অংক"),
    "science": ("general science", "science", "biggan", "সাধারণ বিজ্ঞান", "বিজ্ঞান"),
    "bangla": (
        "charupath",
        "চারুপাঠ",
        "anandapath",
        "আনন্দপাঠ",
        "saptoborna",
        "সপ্তবর্ণা",
        "sahitya kanika",
        "সাহিত্য কণিকা",
        "bangla sahitya",
        "bangla",
        "বাংলা",
    ),
    "english": ("english for today", "eft", "english", "ইংরেজি"),
    "ict": ("ict", "তথ্য ও যোগাযোগ"),
    "bgs": (
        "bangladesh and global studies",
        "bangladesh o bishwo porichoy",
        "bangladesh o bishwa porichoy",
        "bishwo porichoy",
        "bishwa porichoy",
        "global studies",
        "bgs",
        "বাংলাদেশ ও বিশ্বপরিচয়",
        "বাংলাদেশ ও বিশ্ব পরিচয়",
        "বিশ্বপরিচয়",
        "বিশ্ব পরিচয়",
    ),
    "islam": ("islam", "ইসলাম"),
    "higher_math": (
        "higher mathematics",
        "higher math",
        "higher-math",
        "ucchotoro gonit",
        "ucchotor gonit",
        "uchchotoro gonit",
        "uchchotor gonit",
        "ucchotor",
        "উচ্চতর গণিত",
        "উচ্চতরগণিত",
        "হায়ার ম্যাথ",
        "হায়ার ম্যাথ",
    ),
    "physics": ("physics", "podarthobiggan", "পদার্থবিজ্ঞান", "podartho", "পদার্থ"),
    "chemistry": ("chemistry", "roshayonbiggan", "রসায়নবিজ্ঞান", "roshayon", "রসায়ন"),
    "biology": ("biology", "jibbiggan", "জীববিজ্ঞান"),
    "bangla_grammar": ("bangla grammar", "বাংলা ব্যাকরণ"),
    "english_grammar": (
        "english grammar and composition",
        "english grammar",
        "grammar and composition",
        "ইংরেজি ব্যাকরণ",
    ),
    # SSC commerce / arts / optional subjects (graph v3, class 9-10)
    "accounting": ("accounting", "hisabbiggan", "hisab biggan", "হিসাববিজ্ঞান", "হিসাব বিজ্ঞান"),
    "finance": (
        "finance and banking",
        "finance banking",
        "finance",
        "banking",
        "ফিন্যান্স ও ব্যাংকিং",
        "ফিন্যান্স",
        "ফিনান্স",
        "ব্যাংকিং",
    ),
    "business": (
        "business entrepreneurship",
        "business uddog",
        "ব্যবসায় উদ্যোগ",
        "ব্যবসায় উদ্যোগ",
        "ব্যবসায় উদ্যোগ বই",
    ),
    "geography": ("geography and environment", "geography", "bhugol", "ভূগোল ও পরিবেশ", "ভূগোল"),
    "economics": ("economics", "orthoniti", "অর্থনীতি"),
    "civics": (
        "civics and citizenship",
        "civics",
        "pouroniti",
        "পৌরনীতি ও নাগরিকতা",
        "পৌরনীতি",
        "নাগরিক শিক্ষা",
    ),
    "history": (
        "history of bangladesh",
        "bangladesh history",
        "history",
        "itihas",
        "বাংলাদেশের ইতিহাস ও বিশ্বসভ্যতা",
        "বাংলাদেশের ইতিহাস",
        "ইতিহাস",
    ),
    "career": (
        "career education",
        "career",
        "kormo o jibonmukhi",
        "কর্ম ও জীবনমুখী শিক্ষা",
        "কর্ম ও জীবনমুখী",
        "জীবনমুখী শিক্ষা",
        "ক্যারিয়ার শিক্ষা",
        "ক্যারিয়ার",
    ),
    "physical_education": (
        "physical education",
        "sharirik shikkha",
        "sharirik shiksha",
        "শারীরিক শিক্ষা ও স্বাস্থ্য",
        "শারীরিক শিক্ষা",
        "স্বাস্থ্য শিক্ষা",
    ),
    "agriculture": ("agriculture studies", "agriculture", "krishi shikkha", "কৃষিশিক্ষা", "কৃষি শিক্ষা"),
    "home_science": ("home science", "garhasthya biggan", "গার্হস্থ্যবিজ্ঞান", "গার্হস্থ্য বিজ্ঞান", "গার্হস্থ্য"),
    "arts": ("arts and crafts", "charu o karukala", "চারু ও কারুকলা", "চারুকলা"),
    # Topic hints so non-structured queries still hard-filter subject
    "_ict_topic": (
        "ram",
        "rom",
        "computer",
        "কম্পিউটার",
        "ইন্টারনেট",
        "software",
        "hardware",
        "binary",
        "বাইনারি",
        "hexadecimal",
        "octal",
        "number system",
        "সংখ্যা পদ্ধতি",
        "logic gate",
        "লজিক গেট",
        "machine code",
        "মেশিন কোড",
    ),
    "_islam_topic": (
        "islamer stambha",
        "five pillars",
        "ইসলামের স্তম্ভ",
        "নামাজ",
        "রোজা",
        "হজ",
        "যাকাত",
        "কালেমা",
        "truthfulness",
        "sotobadita",
        "সত্যবাদিতা",
        "সত্যবাদী",
        "সততা",
    ),
    "_bgs_topic": (
        "independence of bangladesh",
        "bangladesh independence",
        "independence",
        "স্বাধীন বাংলাদেশ",
        "বাংলাদেশের স্বাধীনতা",
        "স্বাধীনতা",
        "language movement",
        "ভাষা আন্দোলন",
        "বঙ্গবন্ধু",
        "rivers of bangladesh",
        "bangladesh rivers",
        "নদী",
        "nodi",
        "পদ্মা",
        "মেঘনা",
        "যমুনা",
        "ক্ষুদ্র নৃ-গোষ্ঠী",
        "দুর্যোগ",
        "সামাজিকীকরণ",
        "প্রাকৃতিক সম্পদ",
        "আন্তর্জাতিক সহযোগী",
        "জনসংখ্যা ও উন্নয়ন",
        "টেকসই উন্নয়ন",
        "sdg",
        "ethnic group",
        "disaster management",
    ),
    "_bangla_grammar_topic": (
        "সমাস",
        "সন্ধি",
        "কারক",
        "ব্যাসবাক্য",
        "সাধু",
        "চলিত",
        "উপসর্গ",
        "প্রত্যয়",
        "ধ্বনি",
        "বর্ণ",
        "শব্দ",
        "পদ",
        "বাক্য",
        "লিঙ্গ",
        "বচন",
        "পুরুষ",
        "সমার্থক",
        "বিপরীতার্থক",
        "এক কথায় প্রকাশ",
        "বাগধারা",
        "যতিচিহ্ন",
        "samas",
        "sandhi",
        "karak",
        "bakko",
        "shobdo",
    ),
    "_english_grammar_topic": (
        "tense",
        "present tense",
        "past tense",
        "future tense",
        "voice",
        "narration",
        "direct speech",
        "indirect speech",
        "article",
        "preposition",
        "sentence",
        "verb",
        "noun",
        "pronoun",
        "adjective",
        "adverb",
        "modal",
        "punctuation",
        "synonym",
        "antonym",
        "degree",
        "comparison",
        "parts of speech",
        "subject verb agreement",
        "right form of verb",
        "tag question",
        "suffix",
        "prefix",
        "spelling",
        "capitalization",
        "composition",
        "paragraph writing",
        "letter writing",
        "application writing",
        "essay writing",
        "grammar",
    ),
    "_science_topic": ("measurement", "পরিমাপ ও একক", "একক"),
    "_biology_topic": (
        "photosynthesis",
        "সালোকসংশ্লেষণ",
        "saloksongshleshon",
        "salokshongshleshon",
        "meiosis",
        "মিয়োসিস",
        "mitosis",
        "মাইটোসিস",
        "mitochondria",
        "মাইটোকন্ড্রিয়া",
        "cell division",
        "কোষ বিভাজন",
    ),
    "_accounting_topic": (
        "debit",
        "credit",
        "journal entry",
        "journal",
        "ledger",
        "trial balance",
        "ডেবিট",
        "ক্রেডিট",
        "জাবেদা",
        "jabeda",
        "khotian",
        "reoyamil",
        "খতিয়ান",
        "রেওয়ামিল",
        "হিসাবের বই",
    ),
    "_finance_topic": (
        "bank account",
        "central bank",
        "commercial bank",
        "cheque",
        "bank loan",
        "ব্যাংক হিসাব",
        "কেন্দ্রীয় ব্যাংক",
        "বাণিজ্যিক ব্যাংক",
        "চেক",
        "আমানত",
        "bank",
        "ব্যাংক",
    ),
    "_business_topic": (
        "entrepreneurship",
        "entrepreneur",
        "উদ্যোক্তা",
        "uddokta",
        "uddogta",
        "uddyogta",
        "শিল্প উদ্যোগ",
        "ব্যবসায়িক উদ্যোগ",
    ),
    "_geography_topic": (
        "climate",
        "weather",
        "monsoon",
        "jalbayu",
        "abohawa",
        "earthquake",
        "জলবায়ু",
        "আবহাওয়া",
        "মৌসুমি বায়ু",
        "ভূমিকম্প",
        "অক্ষাংশ",
        "দ্রাঘিমা",
    ),
    "_economics_topic": (
        "demand and supply",
        "demand",
        "supply",
        "chahida",
        "jogan",
        "elasticity",
        "national income",
        "চাহিদা ও যোগান",
        "চাহিদা",
        "যোগান",
        "স্থিতিস্থাপকতা",
        "জাতীয় আয়",
    ),
    "_civics_topic": (
        "constitution",
        "democracy",
        "songbidhan",
        "shongbidhan",
        "citizen rights",
        "সংবিধান",
        "গণতন্ত্র",
        "নাগরিক অধিকার",
        "মৌলিক অধিকার",
    ),
    "_history_topic": (
        "liberation war",
        "muktijuddho",
        "1971",
        "১৯৭১",
        "মুক্তিযুদ্ধ",
        "স্বাধীনতা যুদ্ধ",
        "বিশ্বসভ্যতা",
    ),
    "_career_topic": ("career planning", "পেশা নির্বাচন", "কর্মজীবন"),
    "_physical_education_topic": (
        "physical fitness",
        "শারীরিক সক্ষমতা",
        "খেলাধুলা",
        "ব্যায়াম",
        "kheladhula",
    ),
    "_agriculture_topic": (
        "crop production",
        "ফসল উৎপাদন",
        "মাটির উর্বরতা",
        "সেচ ব্যবস্থা",
        "krishi",
        "কৃষি",
        "বীজ",
        "সার",
        "কীটনাশক",
        "মৎস্য",
        "পশুপালন",
        "হাঁস-মুরগি",
    ),
    "_home_science_topic": (
        "nutrition",
        "পুষ্টি",
        "খাদ্য ও পুষ্টি",
        "গৃহ ব্যবস্থাপনা",
        "garhasthya",
        "খাদ্য",
        "সেলাই",
        "বুনন",
        "শিশু যত্ন",
        "পরিবার",
    ),
    "_arts_topic": ("drawing", "painting", "চিত্রাঙ্কন", "রঙের ব্যবহার"),
}


@dataclass
class StructuredIntent:
    kind: str  # "exercise" | "page" | "chapter" | "subsection"
    chapter: int | None = None
    section: str | None = None  # e.g. "9.1"
    problem_no: int | None = None
    page: int | None = None
    subject: str | None = None
    class_level: int | None = None
    part: int | None = None  # পাঠ / subsection part number
    unit: int | None = None  # English For Today / Grammar unit
    lesson: int | None = None  # English lesson within a unit
    problem_letter: str | None = None  # lettered question A/B/C (English)
    question_type: str | None = None  # graph v4: mcq | creative | exercise
    # graph v6 exercise_kind: onushiloni | mcq | creative | activity |
    # task | exercise. Problem numbers repeat across kinds, so the
    # kind a student named must score/filter, not just question_type
    # (most v6 chunks carry exercise_kind without question_type).
    exercise_kind: str | None = None


def _ascii(text: str) -> str:
    return (text or "").lower().translate(_BN_DIGITS)


# English/Banglish topic words whose textbook chunks are Bangla:
# without the alias a "chapter 2 subset" ask never matches the
# উপসেট chunks (which live in Higher Math chapter 1), so retrieval
# returned only chapter-2 chunks and the chip claimed chapter 2.
_TOPIC_ALIASES = {
    "subset": ("subset", "উপসেট"),
    "uposet": ("উপসেট", "subset"),
    "উপসেট": ("উপসেট", "subset"),
    "power": ("power", "শক্তি", "পাওয়ার"),
    "set": ("set", "সেট"),
    "pattern": ("pattern", "প্যাটার্ন"),
    "photosynthesis": ("photosynthesis", "সালোকসংশ্লেষণ"),
    "function": ("function", "ফাংশন"),
}

_TOPIC_STOP = _STOP | {
    "chapter",
    "ch",
    "chap",
    "অধ্যায়",
    "অধ্যায়",
    "oddhay",
    "oddhyay",
    "brief",
    "briefly",
    "short",
    "সংক্ষেপে",
    "সংক্ষিপ্ত",
    "বিস্তারিত",
    "explain",
    "বুঝিয়ে",
    "বুঝিয়ে",
    "বুঝাও",
    "দাও",
    "বলো",
    "summary",
    "সারসংক্ষেপ",
    "overview",
    "theke",
    "থেকে",
    "from",
    "in",
    "of",
    "higher",
    "math",
    "mathematics",
    "গণিত",
    "উচ্চতর",
    "class",
    # UI artifacts / subject names are not topic evidence: the
    # bilingual subject prefix and the Bangla brief suffix
    # ("উত্তর দাও — মূল পয়েন্টগুলোই...") otherwise topic-hit later
    # textbook chunks and drag chapter-summary chips to later
    # pages (Chapter 1: Page 7/8 in English, পৃষ্ঠা ১৬/১৭ in Bangla).
    "বিষয়",
    "subject",
    "বাংলা",
    "bangla",
    "english",
    "ইংরেজি",
    "বিজ্ঞান",
    "science",
    "উত্তর",
    "মূল",
    "পয়েন্টগুলোই",
    "অপ্রয়োজনীয়",
    "বিস্তার",
    "নয়",
    "বিস্তারিতভাবে",
    "ধাপে",
    "answer",
    "key",
    "points",
    "only",
    "unnecessary",
    "detail",
    "detailed",
    "step",
    "শ্রেণি",
    "শ্রেণী",
    "ssc",
    "boi",
    "বই",
    "বইয়ের",
    "book",
    "kake",
    "কাকে",
    "bole",
    "বলে",
    "ki",
    "কী",
    "what",
    "is",
    "example",
    "উদাহরণ",
    "dao",
    "den",
    "please",
    "ektu",
}


def strip_ui_artifacts(query: str) -> str:
    """Remove frontend-added subject prefix / answer-length suffix.

    Both are UI metadata, not the student's words: the bilingual
    prefix ("[বিষয় / Subject: বাংলা (Bangla)]") and the brief/detailed
    suffix in either UI language must not vote on answer language
    or count as topic evidence in retrieval/citation derivation.
    """
    text = re.sub(r"^\s*\[বিষয়\s*/\s*Subject:[^\]]*\]\s*", " ", query or "")
    text = re.sub(
        r"\(\s*(?:Please answer (?:briefly|in detail)"
        r"|সংক্ষেপে উত্তর দাও|বিস্তারিতভাবে ধাপে ধাপে বুঝিয়ে উত্তর দাও)"
        r"[^)]*\)",
        " ",
        text,
        flags=re.I,
    )
    return text


def query_topic_tokens(query: str) -> set[str]:
    """Topic words in a structured ask, alias-expanded.

    "Higher Math chapter 2 subset" -> {subset, উপসেট};
    "Chapter 1" / "অধ্যায় ১" -> set() (chapter-number-only ask).
    Deterministic evidence for which chapter really teaches the
    topic, instead of parsing the LLM's correction phrasing.
    """
    out: set[str] = set()
    for tok in _TOKEN_RE.findall(_ascii(strip_ui_artifacts(query))):
        if tok.isdigit() or len(tok) < 3 or tok in _TOPIC_STOP:
            continue
        out.update(_TOPIC_ALIASES.get(tok, (tok,)))
    return out


def topic_hit_count(tokens: set[str], *texts: str) -> int:
    """Distinct topic tokens present in any of the texts."""
    if not tokens:
        return 0
    hay = " ".join(t or "" for t in texts).lower()
    return sum(1 for t in tokens if t in hay)


def detect_subject_with_strength(query: str) -> tuple[str | None, str]:
    """(subject, 'explicit'|'topic'|'none'). Topic hints must not
    hard-filter as strongly as a named book (audit: পদ⊂সম্পদ,
    বীজ⊂বীজগণিত, হজ⊂সহজ wrong-subject pools)."""
    subj = _detect_subject_impl(query)
    return subj, _LAST_SUBJECT_STRENGTH[0]


_LAST_SUBJECT_STRENGTH = ["none"]


# --- Book language (Bangla version BV / English version EV) ---
# Graph v12 adds EV books beside the BV ones (book_key ..._ev).
# Language is a hard filter within the asked subject's pool, with
# pool-existence fallback: an English ask on a BV-only subject
# (graph v11 physics) still searches BV, and a Bangla ask on the
# English subject still searches EN. Without a subject there is no
# pool to judge existence against, so no filter is applied (an
# English Newton ask must still find the BV physics chunks).
_EN_SUBJECTS = {"english", "english_grammar"}
_VERSION_PHRASE_RE = re.compile(
    r"\b(english|bangla|bengali)\s+version\b"
    r"|(ইংরেজি|ইংরেজী|বাংলা)\s*(?:ভার্সন|সংস্করণ)"
    r"|\b(ingreji|ingrezi)\s+version\b",
    re.I,
)


def normalize_language(value: Any) -> str | None:
    """'bn' | 'en' | None from language/medium/version spellings."""
    v = str(value or "").strip().lower().replace("-", "_").replace(" ", "_")
    if v in ("bn", "bangla", "bengali", "bv", "bangla_version", "banglish"):
        return "bn"
    if v in ("en", "english", "ev", "english_version"):
        return "en"
    return None


def explicit_version_language(query: str) -> str | None:
    """Book version named in the query, last mention wins.

    "english version physics chapter 3" -> en,
    "বাংলা ভার্সন পদার্থবিজ্ঞান" -> bn. A bare subject mention
    ("english grammar") is not a version phrase.
    """
    hits = list(_VERSION_PHRASE_RE.finditer(query or ""))
    if not hits:
        return None
    word = next(g for g in hits[-1].groups() if g).lower()
    return "en" if word in ("english", "ingreji", "ingrezi", "ইংরেজি", "ইংরেজী") else "bn"


def node_language(props: dict[str, Any]) -> str:
    """Book language of a graph node: explicit prop, then the
    _ev book_key suffix (graph v12 EV books), then subject
    (English subjects are EN, everything else defaults BV)."""
    for key in ("language", "medium", "version"):
        lang = normalize_language(props.get(key))
        if lang:
            return lang
    if re.search(r"(?:^|_)ev(?:_|$)", str(props.get("book_key") or "").lower()):
        return "en"
    if str(props.get("subject") or "").lower() in _EN_SUBJECTS:
        return "en"
    return "bn"


def effective_pool_language(requested: str | None, pool_languages: Any) -> str | None:
    """Hard-filter language for a subject pool, with fallback.

    Requested language present in the pool -> filter to it.
    Absent but the other language exists -> filter to the other
    (BV-only subject + English ask searches BV). Empty pool or no
    request -> None (no language filter)."""
    if not requested:
        return None
    langs = set(pool_languages or ())
    if requested in langs:
        return requested
    other = "bn" if requested == "en" else "en"
    return other if other in langs else None


def detect_subject(query: str) -> str | None:
    """Subject named/hinted in any query (structured or not).

    Longest alias wins so 'bangla grammar'/'higher math' beat the base
    subject, and topic hints (RAM, five pillars, ভাষা আন্দোলন, সমাস)
    map to their book. Returns graph subject value or None.
    """
    subj = _detect_subject_impl(query)
    return subj


def _detect_subject_impl(query: str) -> str | None:
    q = _ascii(query)
    # Book-version phrase is not a subject: "english version
    # physics" is Physics (EV), "bangla version physics" is
    # Physics (BV) -- neither is the English/Bangla subject.
    q = _VERSION_PHRASE_RE.sub(" ", q)
    # Stream/group names are not subjects: "science group physics" is
    # Physics (not general বিজ্ঞান), "humanities group history" is
    # History, "বিজ্ঞান বিভাগের পদার্থবিজ্ঞান" is Physics. Strip the
    # group phrase so its keyword cannot collide with the subject.
    q = re.sub(
        r"\b(?:science|commerce|arts|humanities|business studies)\s+(?:group|stream|section)\b",
        " ",
        q,
    )
    q = re.sub(r"(?:বিজ্ঞান|ব্যবসায়|ব্যবসায়|মানবিক)\s*(?:বিভাগ|শাখা)(?:ের|র)?", " ", q)
    # Explicit subject/book name always beats a topic hint: "BGS
    # liberation war" is BGS, not History; "English grammar tense" is
    # grammar, not English For Today. Short Latin aliases need word
    # boundaries so ram/ict/bgs do not fire inside other words.
    for topic_pass in (False, True):
        best, best_len, best_pri = None, 0, -1
        # Specific SSC subjects beat generic ones on equal-length hits
        # ("SSC science physics": physics, not বিজ্ঞান general science).
        _pri = {
            "physics": 9,
            "chemistry": 9,
            "biology": 9,
            "higher_math": 9,
            "accounting": 8,
            "finance": 8,
            "business": 8,
            "geography": 8,
            "economics": 8,
            "civics": 8,
            "history": 8,
            "bangla_grammar": 8,
            "english_grammar": 8,
            "home_science": 8,
            "science": 1,
            "math": 1,
            "bangla": 1,
            "english": 1,
        }
        for key, words in _SUBJECT_WORDS.items():
            if key.startswith("_") != topic_pass:
                continue
            subj = key[1:].removesuffix("_topic") if key.startswith("_") else key
            for w in words:
                if w.isascii():
                    hit = bool(re.search(rf"\b{re.escape(w)}\b", q))
                elif len(w) <= 3:
                    hit = bool(
                        re.search(rf"(?<![\u0980-\u09ff]){re.escape(w)}(?![\u0980-\u09ff])", q)
                    )
                else:
                    hit = w in q
                if hit and (len(w), _pri.get(subj, 5)) > (best_len, best_pri):
                    best, best_len, best_pri = subj, len(w), _pri.get(subj, 5)
        if best:
            _LAST_SUBJECT_STRENGTH[0] = "topic" if topic_pass else "explicit"
            return best
    _LAST_SUBJECT_STRENGTH[0] = "none"
    return None


_SSC_ONLY_FALLBACK = {
    "biology": "science",
    "history": "bgs",
    "civics": "bgs",
    "economics": "bgs",
    "geography": "bgs",
    "physics": "science",
    "chemistry": "science",
    "higher_math": "math",
}


def resolve_subject_for_class(subject: str | None, class_level: int | None) -> str | None:
    """SSC-only books are stored at class 9; for classes 6-8 map topic
    subjects to the junior book that actually contains them (biology
    photosynthesis -> science, history/civics -> BGS) instead of
    hard-filtering to an empty pool."""
    if subject and class_level in (6, 7, 8) and subject in _SSC_ONLY_FALLBACK:
        return _SSC_ONLY_FALLBACK[subject]
    return subject


# Graph v4 adds junior (6-8) Agriculture / Home Science / Arts and
# Physical Education (6-9), so the SSC-book fallback below is now only
# a safety net for older graph exports / missing junior pools: it is
# harmless with v4 because resolve_scope is only reached with the
# junior class when that pool exists... see search(): junior subjects
# keep their class. Keep the set for v3 compatibility.
_SSC_BOOK_ONLY = {
    "accounting",
    "finance",
    "business",
    "career",
    "agriculture",
    "home_science",
    "arts",
}


def resolve_scope(subject: Any, class_level: Any) -> Any:
    """(subject, class) actually present in the graph for this query."""
    subj = resolve_subject_for_class(subject, class_level)
    if subj in _SSC_BOOK_ONLY and class_level in (6, 7, 8):
        return subj, 9
    return subj, class_level


class _PageMatch:
    """Minimal match shim carrying the resolved page number."""

    def __init__(self, page: str) -> None:
        self._page = page

    def group(self, i: int = 0) -> str:
        return self._page


def parse_structured_intent(query: str) -> StructuredIntent | None:
    """Parse exercise / page / chapter references (Bangla/English/Banglish).

    Examples: "chapter 9.1 er 6 no math", "অনুশীলনী ২.১ এর ২ নং",
    "science boi er 42 no page", "পৃষ্ঠা ৪২", "English unit 3 lesson 2
    question B", "BGS chapter 2" (chapter overview, not an exercise).
    A page number is never a problem/math number.
    """
    q = _ascii(query)
    subject = detect_subject(query)
    cls = None
    if re.search(r"\bssc\b|এসএসসি|class\s*(?:9|10)\s*[-–]\s*(?:9|10)", q):
        cls = 9  # SSC books stored at class 9 (9-10)
    m = re.search(r"(?:class|শ্রেণি|শ্রেণী|ক্লাস)\s*([6-9]|10)\b", q)
    if m and cls is None:
        cls = int(m.group(1))
    if cls is None:
        word_cls = {"six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10}
        mw = re.search(r"\bclass\s+(six|seven|eight|nine|ten)\b", q)
        if mw:
            cls = word_cls[mw.group(1)]
    # Page first: "42 no page", "page 42", "p.42", "পৃষ্ঠা নং ৪২".
    # "page 5" wins over "chapter 1 page 5" (leftmost regex would
    # otherwise capture the chapter number as the page).
    _pm = re.search(
        r"(?:page|পৃষ্ঠা|prishtha|pristha)\s*(?:no|number|নং|নম্বর)?\.?\s*(\d+)",
        q,
    )
    if _pm:
        page_m: _PageMatch | None = _PageMatch(_pm.group(1))
    else:
        _pm2 = re.search(
            r"(\d+)\s*(?:no|number|নং|নম্বর)?\.?\s*(?:page|পৃষ্ঠা|prishtha|pristha)\b"
            r"|\bp\.?\s*(\d{1,3})\b(?=.*(?:explain|bujh|বুঝ|page|পৃষ্ঠা))",
            q,
        )
        page_m = _PageMatch(_pm2.group(1) or _pm2.group(2)) if _pm2 else None
    if page_m:
        _ch_m = re.search(
            r"(?:chapter|ch|chap|অধ্যায়|অধ্যায়|oddhay|oddhyay)"
            r"\s*(?:er|এর|of)?\s*(\d+)(?:\.(\d+))?",
            q,
        )
        return StructuredIntent(
            "page",
            page=int(page_m.group(1)),
            chapter=int(_ch_m.group(1)) if _ch_m else None,
            section=(f"{_ch_m.group(1)}.{_ch_m.group(2)}" if _ch_m and _ch_m.group(2) else None),
            subject=subject,
            class_level=cls,
        )
    unit = lesson = part = None
    mu = re.search(r"\bunit\s*[-–]?\s*(\d+)", q)
    if mu:
        unit = int(mu.group(1))
    ml = re.search(r"\blesson\s*[-–]?\s*(\d+)", q)
    if ml:
        lesson = int(ml.group(1))
    pm_part = re.search(
        r"(?:পাঠ|path|part|অংশ|subsection|sub-section|sub section|উপঅধ্যায়|উপ-অধ্যায়)"
        r"\s*[-–]?\s*(\d+)(?!\s*\.\s*\d)",
        q,
    )
    if pm_part:
        part = int(pm_part.group(1))
    elif lesson is not None and subject not in ("english", "english_grammar"):
        part = lesson
    # "subsection 2.3" / "2.3 section" / "অংশ ২.৩": a v6 subsection_id
    # coordinate, not an exercise label. Previously only the chapter
    # regex could set section, so these fell through to lexical search.
    subsection_section = None
    _msub = re.search(
        r"(?:subsection|sub-section|sub section|section|অংশ|উপঅধ্যায়|উপ-অধ্যায়)"
        r"\s*[-–]?\s*(\d+)\.(\d+)"
        r"|(\d+)\.(\d+)\s*(?:subsection|sub-section|section|অংশ)",
        q,
    )
    if _msub:
        _a = _msub.group(1) or _msub.group(3)
        _b = _msub.group(2) or _msub.group(4)
        subsection_section = f"{_a}.{_b}"
    chapter = section = None
    m = re.search(
        r"(?:chapter|ch|chap|অধ্যায়|অধ্যায়|oddhay|oddhyay|অনুশীলনী|onushiloni|onushilony|onusiloni|anushiloni|onushilni|exercise|ex)"
        r"\s*(?:er|এর|of)?\s*(\d+)(?:\.(\d+))?",
        q,
    ) or re.search(
        r"\b(\d+)\.(\d+)\b(?=.*(?:no|নং|নম্বর|math|অঙ্ক|অংক|question|প্রশ্ন|exercise|অনুশীলনী|subsection|section|path|পাঠ|অংশ))",
        q,
    )
    if m:
        chapter = int(m.group(1))
        if m.group(2):
            section = f"{m.group(1)}.{m.group(2)}"
        if re.match(
            r"(?:exercise|ex|onushiloni|onushilony|onusiloni|anushiloni|অনুশীলনী)\s+(?:er|এর|theke|থেকে)\b",
            q[m.start() :],
        ):
            chapter = section = None  # "exercise er 3 no" = problem 3
    # English "unit 4 exercise 2": the exercise number is not a chapter.
    if subject in ("english", "english_grammar") and unit is not None and chapter == unit:
        chapter = None
    problem = None
    letter = None
    rest = q
    if m:
        rest = q[: m.start()] + " " + q[m.end() :]
    # "question no 5", "no. 5", "5 number question", "প্রশ্ন নং ৫", "Q5"
    pm = None
    if (
        chapter is None
        and m
        and re.match(
            r"(?:exercise|ex|onushiloni|onushilony|onusiloni|anushiloni|অনুশীলনী)\s+(?:er|এর|theke|থেকে)\b",
            q[m.start() :],
        )
    ):

        class _PM:  # captured number is the problem, not chapter
            def group(self, i: Any) -> Any:
                return m.group(1) if i == 1 and m is not None else None

        pm = _PM()
    pm = cast(
        Any,
        pm
        or re.search(
            r"(?:question|q|প্রশ্ন|proshno)\s*(?:no|number|নং|নম্বর)?\.?\s*(\d+)"
            r"|(?:^|\s)no\.?\s*(\d+)\b"
            r"|(\d+)\s*(?:no|number|নং|নম্বর|নাম্বার)\b",
            rest,
        ),
    )
    if pm:
        problem = int(pm.group(1) or pm.group(2) or pm.group(3))
    if problem is None:
        lm = re.search(
            r"(?:question|activity|task|exercise|প্রশ্ন)\s*([a-e])\b|\b([a-e])\s*(?:no|number)\b",
            rest,
        )
        if lm and subject in ("english", "english_grammar", None):
            letter = (lm.group(1) or lm.group(2)).upper()
            problem = ord(letter) - 64
    qtype = (
        "mcq"
        if re.search(r"\bmcq\b|বহুনির্বাচনি|বহুনির্বাচনী", q)
        else "creative"
        if "সৃজনশীল" in q or "creative" in q
        else None
    )
    exercise_kind = (
        "mcq"
        if qtype == "mcq"
        else "creative"
        if qtype == "creative"
        else "activity"
        if re.search(r"\bactivity\b", q)
        else "task"
        if re.search(r"\btask\b", q)
        else "onushiloni"
        if any(
            w in q
            for w in ("অনুশীলনী", "onushiloni", "onushilony", "onusiloni", "anushiloni", "onushilni")
        )
        else None
    )  # generic exercise/ex: no kind (math = onushiloni)
    if subsection_section and section is None:
        section = subsection_section
        if chapter is None:
            chapter = int(subsection_section.split(".")[0])
    has_exercise_word = any(
        w in q
        for w in (
            "exercise",
            "অনুশীলনী",
            "onushiloni",
            "onushilony",
            "onusiloni",
            "anushiloni",
            "question",
            "প্রশ্ন",
            "proshno",
            "activity",
            "task",
            "সৃজনশীল",
            "নমুনা",
        )
    )
    if chapter is not None and (problem is not None or section or has_exercise_word):
        # Never default an unnamed book/subject to Math.
        return StructuredIntent(
            "exercise",
            chapter=chapter,
            section=section,
            problem_no=problem,
            subject=subject,
            class_level=cls,
            part=part,
            unit=unit,
            lesson=lesson,
            problem_letter=letter,
            question_type=qtype,
            exercise_kind=exercise_kind,
        )
    if (
        problem is None
        and not has_exercise_word
        and (subsection_section is not None or part is not None)
    ):
        # "chapter 2 path 3 bujhiye dao" / "subsection 2.3" / "পাঠ ৩":
        # a bold-heading/subsection coordinate. Subject may come from
        # the caller profile, so do not require it in the message.
        return StructuredIntent(
            "subsection",
            chapter=chapter,
            section=section,
            subject=subject,
            class_level=cls,
            part=part,
            unit=unit,
            lesson=lesson,
        )
    if chapter is not None and (
        subject
        or cls is not None
        or _SUMMARY_RE.search(q)
        or re.search(
            r"\b(?:summary|overview|bujh|explain|brief|briefly|short)\b|বুঝ|সারসংক্ষেপ|সংক্ষেপ", q
        )
        or not has_exercise_word
    ):
        # "BGS chapter 2 bujhiye dao" / "chapter 5 summary dao": overview.
        # an exercise ranked end-of-chapter questions over the chapter
        # opening (audit: chapter-name/overview misses).
        return StructuredIntent(
            "chapter",
            chapter=chapter,
            subject=subject,
            class_level=cls,
            part=part,
            unit=unit,
            lesson=lesson,
        )
    if problem is not None and (
        has_exercise_word
        or _SOLVE_RE.search(q)
        or re.search(r"\b(?:onko|math|question|proshno)\b|অঙ্ক|প্রশ্ন", q)
    ):
        # "5 no onko ta kore dao" / "exercise er 3 no question": no
        # chapter named; structured search anchors on exercise pools
        # in the named/profile subject instead of lexical guessing.
        return StructuredIntent(
            "exercise",
            problem_no=problem,
            subject=subject,
            class_level=cls,
            part=part,
            unit=unit,
            lesson=lesson,
            problem_letter=letter,
            question_type=qtype,
            exercise_kind=exercise_kind,
        )
    if (unit is not None or lesson is not None or part is not None) and (
        subject or problem is not None
    ):
        kind = (
            "exercise"
            if (problem is not None or has_exercise_word)
            else "subsection"
            if part is not None
            else "chapter"
        )
        return StructuredIntent(
            kind,
            chapter=chapter,
            section=section,
            problem_no=problem,
            subject=subject,
            class_level=cls,
            part=part,
            unit=unit,
            lesson=lesson,
            problem_letter=letter,
        )
    return None


def _bn(num: int) -> str:
    return str(num).translate(str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯"))


_ORDINAL_BN = {
    "প্রথম": 1,
    "দ্বিতীয়": 2,
    "দ্বিতীয়": 2,
    "তৃতীয়": 3,
    "তৃতীয়": 3,
    "চতুর্থ": 4,
    "পঞ্চম": 5,
    "ষষ্ঠ": 6,
    "সপ্তম": 7,
    "অষ্টম": 8,
    "নবম": 9,
    "দশম": 10,
    "একাদশ": 11,
    "দ্বাদশ": 12,
    "ত্রয়োদশ": 13,
    "চতুর্দশ": 14,
    "পঞ্চদশ": 15,
    "ষোড়শ": 16,
    "সপ্তদশ": 17,
    "অষ্টাদশ": 18,
    "ঊনবিংশ": 19,
    "বিংশ": 20,
}
_ORDINAL_EN = {
    "one": 1,
    "two": 2,
    "three": 3,
    "four": 4,
    "five": 5,
    "six": 6,
    "seven": 7,
    "eight": 8,
    "nine": 9,
    "ten": 10,
    "eleven": 11,
    "twelve": 12,
    "thirteen": 13,
    "fourteen": 14,
    "fifteen": 15,
    "sixteen": 16,
    "seventeen": 17,
    "eighteen": 18,
}


def effective_chapter(props: dict) -> int | None:
    """Real chapter number, or None when metadata cannot tell.

    Graph chapter_number is a bucket sequence, not the chapter ordinal,
    for most SSC/junior books whose chapter_title is ordinal-only
    ("প্রথম অধ্যায়" stored at chapter_number=2 in BGS/Physics/Islam...).
    Page-bucket titles ("বিজ্ঞান (pages 1-20)"), sentence titles and
    English Unit/Lesson sequence ids carry no chapter number at all;
    returning the bucket id fabricated wrong chapter chips/filters.
    """
    _v6 = _as_int(props.get("effective_chapter"))
    if _v6:
        return _v6
    title = str(props.get("chapter_title_clean") or props.get("chapter_title") or "").strip()
    m = re.fullmatch(r"(\S+)\s+অধ্যায়\s*[:\-–]?\s*(.{0,60})", title)
    if m and m.group(1) in _ORDINAL_BN and not re.search(r"[।.]", m.group(2)):
        return _ORDINAL_BN[m.group(1)]
    if re.search(r"\(pages\s+\d+\s*-\s*\d+\)", title) or len(title) > 60:
        return None
    if re.match(r"(?i)^(unit|lesson)\b", title):
        return None
    if str(props.get("subject") or "") in ("english", "english_grammar"):
        return None  # sequence id, not a unit/chapter number
    return _as_int(props.get("chapter_number")) or None


def unit_lesson_of(props: dict) -> tuple[int | None, int | None]:
    """(unit, lesson) from an English chapter_title like 'Unit Three'
    or 'Lesson 2: ...'. Lesson chunks do not record their unit."""
    title = str(props.get("chapter_title_clean") or props.get("chapter_title") or "").strip()
    _u, _l = _as_int(props.get("unit_number")), _as_int(props.get("lesson_number"))
    if _u or _l:
        return _u, _l
    mu = re.match(r"(?i)^unit\s+(\w+)", title)
    if mu:
        w = mu.group(1).lower()
        return (int(w) if w.isdigit() else _ORDINAL_EN.get(w)), None
    ml = re.match(r"(?i)^lesson\s+(\d+)", title)
    if ml:
        return None, int(ml.group(1))
    return None, None


def _problem_pattern(no: int) -> re.Pattern:
    # Problem heading: "৬।", "6.", "(৬)", "প্রশ্ন-৬", OCR "৬ |" / "6:"
    return re.compile(rf"(?:^|[\n\s])(?:প্রশ্ন\s*[-–:]?\s*)?\(?(?:{_bn(no)}|{no})\s*[।|\.:)]\s")


def _header_pages(text: str) -> list[int]:
    """Printed page numbers from running headers in OCR text.

    Headers look like "মুনাফা ১৩", "২ গণিত", "বিজ্ঞান ৫" on their own
    line. Graph printed_page is offset from these in most books
    (simulation: header != printed_page in 24/25 sampled chunks), so
    the header is the page the student means.
    """
    out = []
    for m in re.finditer(
        r"(?:^|\n)\s*(?:([০-৯0-9]{1,3})\s+([^\n0-9০-৯]{2,30})"
        r"|([^\n0-9০-৯]{2,30})\s+([০-৯0-9]{1,3}))\s*(?:\n|$)",
        text or "",
    ):
        label = m.group(2) or m.group(3) or ""
        if re.search(
            r"অধ্যায়|অধ্যায়|প্রশ্ন|অনুশীলন|পাঠ|unit|lesson|chapter|exercise|question", label, re.I
        ):
            continue  # chapter/question/unit line, not a page header
        raw = (m.group(1) or m.group(4)).translate(_BN_DIGITS)
        if raw.isdigit() and 1 <= int(raw) <= 500:
            out.append(int(raw))
    return out


def _actual_page_in_text(text: str, page: int) -> bool:
    return page in _header_pages(text)


def graphrag_enabled() -> bool:
    """GraphRAG is the only retrieval now. Flag defaults on."""
    return os.environ.get("FEATURE_GRAPHRAG_ENABLED", "true").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


_HEADING_RE = re.compile(
    r"(?:^|\n)\s*((?:[০-৯0-9]+\.[০-৯0-9]+\s+[^\n]{2,80})"
    r"|(?:পাঠ\s*[-–]?\s*[০-৯0-9]+[^\n]{0,80})"
    r"|(?:অনুশীলন[ীি]\s*[০-৯0-9]+(?:\.[০-৯0-9]+)?[^\n]{0,60})"
    r"|(?:নমুনা প্রশ্ন|সৃজনশীল প্রশ্ন|কর্ম[- ]অনুশীলন[^\n]{0,60})"
    r"|(?:(?:Unit|Lesson|Chapter|Activity|Exercise|Task|Pair work|Group work)\s*[0-9A-Za-z]*[^\n]{0,80})"
    r"|(?:(?:প্রথম|দ্বিতীয়|তৃতীয়|চতুর্থ|পঞ্চম|ষষ্ঠ|সপ্তম|অষ্টম|নবম|দশম|একাদশ|দ্বাদশ)\s+অধ্যায়[^\n]{0,80}))"
)


def extract_headings(text: str) -> list[str]:
    """Section/subsection/exercise headings embedded in chunk OCR text.

    Graph metadata only has chapter_title/topic (often generic/offset),
    so headings like '2.1 স্থিতি এবং গতি', 'পাঠ-৩: ...', 'অনুশীলনী ৯.১',
    'নমুনা প্রশ্ন', 'Unit 3' must be indexed explicitly.
    """
    return [m.group(1).strip() for m in _HEADING_RE.finditer(text or "")][:8]


# OCR / spelling variant folding, applied to BOTH index and query
# tokens (previously normalize_bangla_variants existed but was never
# applied, so সালোকসংশ্লেষণ missed OCR সালোকসংশ্লেষন etc.).
_FOLD = str.maketrans(
    {
        "\u0988": "ই",
        "\u098a": "উ",
        "\u09c0": "ি",
        "\u09c2": "ু",
        "\u09b6": "স",
        "\u09b7": "স",
        "\u09df": "য",
        "\u09dc": "র",
        "\u09dd": "র",
        "\u09a3": "ন",
        "\u0982": "ঙ",
        "\u0981": "",
        "\u09bc": "",
        "\u200c": "",
        "\u200d": "",
        "\u09c8": "\u09c7",
        "\u09cc": "\u09cb",
        "\u09ce": "\u09a4",
    }
)


def _fold(text: str) -> str:
    return (text or "").translate(_FOLD)


def _tokens(text: str) -> list[str]:
    t = _fold((text or "").lower().translate(_BN_DIGITS))
    # Numeric OCR variants (finance/accounting/math audit failures):
    # 1,250 == 1250, 12.50 == 12.5, ৩/৪ == 3/4, 15% == 15 percent.
    t = re.sub(r"(?<=\d),(?=\d)", "", t)
    t = t.replace("%", " percent ").replace("৳", " taka ")
    t = re.sub(r"\b(\d+)\.(\d*?)0+\b", r"\1.\2", t)
    toks = [x for x in _TOKEN_RE.findall(t) if x not in _STOP]
    # Dotted section tokens: "9.1" must not tokenize to bare 9 and 1.
    toks += [f"sec{m}" for m in re.findall(r"\b(\d+)\.(\d+)\b", t) for m in [".".join(m)]]
    return toks


# --- Bangla -> Banglish transliteration (student-50 audit) ---
# Students name chapters in Latin script ("munafa chapter summary",
# "saloksongshleshon bujhai dao"); the index only had Bangla titles,
# so chapter grounding was 1/10. Index transliterated chapter /
# subsection titles (inherent-a and inherent-o variants) so Banglish
# query tokens match without a hand-written alias per chapter.
_CONS = {
    "ক": "k",
    "খ": "kh",
    "গ": "g",
    "ঘ": "gh",
    "ঙ": "ng",
    "চ": "ch",
    "ছ": "chh",
    "জ": "j",
    "ঝ": "jh",
    "ঞ": "n",
    "ট": "t",
    "ঠ": "th",
    "ড": "d",
    "ঢ": "dh",
    "ণ": "n",
    "ত": "t",
    "থ": "th",
    "দ": "d",
    "ধ": "dh",
    "ন": "n",
    "প": "p",
    "ফ": "f",
    "ব": "b",
    "ভ": "v",
    "ম": "m",
    "য": "j",
    "র": "r",
    "ল": "l",
    "শ": "sh",
    "ষ": "sh",
    "স": "s",
    "হ": "h",
    "ড়": "r",
    "ঢ়": "r",
    "য়": "y",
    "ৎ": "t",
}
_VOW = {
    "অ": "o",
    "আ": "a",
    "ই": "i",
    "ঈ": "i",
    "উ": "u",
    "ঊ": "u",
    "ঋ": "ri",
    "এ": "e",
    "ঐ": "oi",
    "ও": "o",
    "ঔ": "ou",
}
_MATRA = {
    "া": "a",
    "ি": "i",
    "ী": "i",
    "ু": "u",
    "ূ": "u",
    "ৃ": "ri",
    "ে": "e",
    "ৈ": "oi",
    "ো": "o",
    "ৌ": "ou",
}


def _translit(text: str, inherent: str = "a") -> str:
    out, i, t = [], 0, str(text or "")
    while i < len(t):
        ch = t[i]
        if ch in _CONS:
            nxt = t[i + 1] if i + 1 < len(t) else ""
            if nxt == "্":  # hasanta: no inherent vowel
                out.append(_CONS[ch])
                i += 2
                continue
            if nxt in _MATRA:
                out.append(_CONS[ch] + _MATRA[nxt])
                i += 2
                continue
            # word-final consonant usually drops inherent in Banglish
            final = not nxt or nxt in " \t\n।.,:;!?()[]-–—/0123456789০১২৩৪৫৬৭৮৯"
            out.append(_CONS[ch] + ("" if final else inherent))
            i += 1
            continue
        if ch in _VOW:
            out.append(_VOW[ch])
        elif ch == "ং":
            out.append("ng")
        elif ch == "ঃ":
            out.append("h")
        elif ch == "ঁ":
            pass
        elif ch.isascii():
            out.append(ch.lower())
        elif ch.isspace():
            out.append(" ")
        i += 1
    return re.sub(r"\s+", " ", "".join(out)).strip()


def _translit_variants(text: str) -> str:
    a, o = _translit(text, "a"), _translit(text, "o")
    # common student spellings: sh->s, ch->c, j->z, v->bh, ph/f, ee/i
    extra = []
    for v in (a, o):
        extra.append(v.replace("sh", "s").replace("chh", "ch").replace("v", "bh"))
    return " ".join(dict.fromkeys([a, o, *extra]))


_SUMMARY_RE = re.compile(
    r"summary|sarangsho|saransho|সারসংক্ষেপ|সারাংশ|সংক্ষেপ|overview|mul kotha|মূল কথা|chapter ta|oddhay ta|অধ্যায়টা|অধ্যায়টি",
    re.I,
)
_SOLVE_RE = re.compile(
    r"solve|somadhan|somadan|সমাধান|kore dao|kore den|kore deo|করে দাও|করে দিন|onko ta|অঙ্কটা|math ta",
    re.I,
)


def _as_int(value: Any) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _in_scope(
    props: dict[str, Any],
    class_level: int | None,
    subject: str | None,
    book_name: str | None,
    chapter_number: int | None = None,
    language: str | None = None,
) -> bool:
    if language and node_language(props) != language:
        return False  # hard filter: BV ask never cites EV book (or reverse)
    if class_level is not None:
        node_class = _as_int(props.get("class_level"))
        want = 9 if class_level == 10 else class_level  # NCTB 9-10 stored as 9
        if node_class != want:
            return False
    if subject and str(props.get("subject") or "").lower() != subject.lower():
        return False  # hard filter: named subject must match exactly
    if book_name and props.get("book_name") not in (None, "", book_name):
        return False
    if chapter_number is not None:
        # Effective (ordinal) chapter, not the bucket sequence id;
        # unknown chapter never hard-filters a chunk out.
        node_chapter = effective_chapter(props)
        if node_chapter is not None and node_chapter != chapter_number:
            return False
    return True


_BN_DIGITS_OUT = str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯")
_ORDINAL_BN_WORDS = "|".join(sorted(_ORDINAL_BN, key=len, reverse=True))


def citation_chapter_title(title: str, chapter_number: int | None) -> str:
    """Chapter label for a citation chip: never a bare chapter word.

    Some chunks store chapter_title="অধ্যায়" with the number only in
    effective_chapter (Higher Math subset, page 7: chip read
    "উচ্চতর গণিত • অধ্যায় • Page 7"). Insert the known number; a
    title with no chapter number gets one prepended; a bare chapter
    word with no known number is omitted rather than shown bare.
    """
    t = str(title or "").strip()
    n = chapter_number if isinstance(chapter_number, int) and chapter_number > 0 else None
    if n is None:
        return "" if re.fullmatch(r"(?:অধ্যায়|অধ্যায়|chapter)", t, re.I) else t
    bn = str(n).translate(_BN_DIGITS_OUT)
    if (
        re.search(r"(?:অধ্যায়|অধ্যায়)\s*[-–:]?\s*[০-৯0-9]", t)
        or re.search(rf"(?:{_ORDINAL_BN_WORDS})\s+(?:অধ্যায়|অধ্যায়)", t)
        or re.search(r"\b(?:chapter|unit|lesson)\s*[-–:]?\s*\d", t, re.I)
    ):
        return t  # already carries its number
    if re.fullmatch(r"(?:অধ্যায়|অধ্যায়)", t):
        return f"অধ্যায় {bn}"
    if re.fullmatch(r"chapter", t, re.I):
        return f"Chapter {n}"
    m = re.match(r"(অধ্যায়|অধ্যায়)(?![\s\-–:]*[০-৯0-9])", t)
    if m:
        return f"অধ্যায় {bn}{t[m.end() :]}"
    m = re.match(r"chapter(?![\s\-–:]*\d)", t, re.I)
    if m:
        return f"Chapter {n}{t[m.end() :]}"
    if t:
        return f"অধ্যায় {bn}, {t}" if re.search(r"[\u0980-\u09ff]", t) else f"Chapter {n}, {t}"
    return f"অধ্যায় {bn}"


def _clean_hit(props: dict[str, Any], score: float, source: str) -> dict[str, Any]:
    chunk_id = str(props.get("chunk_id") or "")
    # Citation must show the real chapter/page, not bucket metadata:
    # ordinal chapter where known; header page only when a unique
    # running header sits within +/-12 of the stored printed_page
    # (otherwise the stored value, never a guessed page).
    stored_page = _as_int(props.get("printed_page"))
    headers = [
        h
        for h in _header_pages(str(props.get("text", "")))
        if stored_page is not None and abs(h - stored_page) <= 12
    ]
    cite_page = _as_int(props.get("true_page_start")) or (
        headers[0] if len(set(headers)) == 1 else stored_page
    )
    cite_page_end = _as_int(props.get("true_page_end")) or cite_page
    if cite_page is not None and cite_page_end is not None and cite_page_end < cite_page:
        cite_page_end = cite_page
    return {
        "chunk_id": chunk_id,
        "text": props.get("text", ""),
        "score": round(float(score), 4),
        "source": source,
        "citation": {
            "book": props.get("book_name") or props.get("book_title") or "",
            "chapter_number": effective_chapter(props),
            "chapter_title": citation_chapter_title(
                props.get("chapter_title_clean") or props.get("chapter_title", ""),
                effective_chapter(props),
            ),
            "printed_page": cite_page,
            "printed_page_end": cite_page_end,
            "chunk_id": chunk_id,
        },
        "book_id": str(props.get("book_id") or ""),
        "chapter_id": str(props.get("chapter_id") or ""),
        "class_level": _as_int(props.get("class_level")),
        "subject": props.get("subject", ""),
        "topic": props.get("topic", ""),
        "content_type": props.get("content_type", ""),
        "subsection_title": props.get("subsection_title", ""),
        "subsection_id": props.get("subsection_id", ""),
        "exercise_id": props.get("exercise_id", ""),
        "exercise_kind": props.get("exercise_kind", ""),
        "language": node_language(props),
        "book_key": str(props.get("book_key") or ""),
    }


_TYPE_PHRASES = {
    "example": "example উদাহরণ",
    "exercise": "exercise অনুশীলনী",
    "formula": "formula সূত্র",
}


def _wanted_node_type(query: str) -> str | None:
    """Typed-node kind a student named, or None.

    "example on page 30" / "পৃষ্ঠা ৩০ এর উদাহরণ" / "formula dao":
    the ask is for the Example/Exercise/Formula node, whose text
    lives in its linked chunk (tagged at index build). Without
    this, page search returned any chunk on that page.
    """
    q = _ascii(query)
    if re.search(r"\bexample\b|উদাহরণ|udahoron|udhahoron", q):
        return "example"
    if re.search(r"\bformula\b|সূত্র|sutro", q):
        return "formula"
    if re.search(r"\bexercise\b|অনুশীলনী|onushiloni|onushilony|onusiloni|anushiloni", q):
        return "exercise"
    return None


class HybridGraphRetriever:
    """Graph-only retriever. Name kept for call-site compatibility."""

    def __init__(
        self,
        store: GraphStore,
        relevance_floor: float = DEFAULT_RELEVANCE_FLOOR,
        hops: int = 2,
        enabled: bool | None = None,
    ) -> None:
        self.store = store
        self.relevance_floor = relevance_floor
        self.hops = max(1, min(hops, 2))
        self.enabled = graphrag_enabled() if enabled is None else enabled
        # (node, None, doc_len): per-doc token Counters are folded
        # into the flat inverted index below and then dropped, which
        # net-reduces resident memory vs keeping both.
        self._index: list[tuple[Node, None, int]] | None = None
        self._avg_len = 1.0
        # Per-doc title metadata aligned with _index:
        # (ct_text, title_tokens, st_tokens). Was a dict of dicts
        # with per-doc sets/strings (~102 MB deep for 36k docs);
        # chapter/subsection values repeat across chunks, so the
        # strings and frozensets are shared objects (~5 MB).
        self._meta: list[tuple[str, frozenset, frozenset]] = []
        self._page_offset: dict[str, int] = {}
        # Inverted index: token -> (start, end) into flat posting
        # arrays (doc index, tf). Search scores only candidate docs
        # that share a query/title token instead of full-scanning
        # every seed doc's Counter on every query (the CPU/GIL
        # bottleneck that serialized concurrent chats).
        # token -> vocab index; posting range is
        # _posting_starts[i]:_posting_starts[i+1] (df = range len,
        # so no separate df Counter is kept).
        self._postings: dict[str, int] = {}
        self._posting_starts = array("i")
        self._posting_docs = array("i")
        self._posting_tf = array("H")
        self._vocab: list[str] = []
        # Chapter-title token -> doc indices, for the exact-phrase /
        # long-token title boosts that can fire on a substring match
        # with no BM25 token match.
        self._ct_postings: dict[str, array] = {}
        self._ct_vocab: list[str] = []
        # Structured search scope: (class_level, subject_lower) ->
        # deduped Chunk nodes in index order (the exact set the old
        # full scan filtered down to, precomputed once).
        self._scope_chunks: dict[tuple, list[tuple[int, Node]]] = {}
        # chunk node id -> {"example"|"exercise"|"formula"} from the
        # typed graph nodes linked to that chunk. Example/Exercise
        # nodes carry no text of their own (audit: 43%/37% pass), so
        # the linked chunk IS their indexed text; this tag is what
        # lets a type-named ask ("example on page 30") rank that
        # chunk above other chunks on the same page. ~3.5k entries.
        self._types_by_node_id: dict[str, frozenset] = {}

    # Shared index per graph version: previously every chat request
    # rebuilt/tokenized all 37k seed nodes (main OOM/latency risk).
    _shared_cache: dict = {}
    _build_lock: Any = None  # threading.Lock, created lazily

    def _ensure_index(self) -> None:
        if self._index is not None:
            return
        import threading

        if type(self)._build_lock is None:
            type(self)._build_lock = threading.Lock()
        with type(self)._build_lock:
            self._ensure_index_locked()

    def _ensure_index_locked(self) -> None:
        if self._index is not None:
            return
        try:
            key = (id(self.store), len(self.store.all_nodes()))
        except Exception:
            key = None
        cached = self._shared_cache.get(key) if key else None
        if cached is not None:
            (
                self._index,
                self._avg_len,
                self._meta,
                self._page_offset,
                self._postings,
                self._posting_starts,
                self._posting_docs,
                self._posting_tf,
                self._vocab,
                self._ct_postings,
                self._ct_vocab,
                self._scope_chunks,
                self._types_by_node_id,
            ) = cached
            return
        self._build_index()
        if key:
            type(self)._shared_cache.clear()
            type(self)._shared_cache[key] = (
                self._index,
                self._avg_len,
                self._meta,
                self._page_offset,
                self._postings,
                self._posting_starts,
                self._posting_docs,
                self._posting_tf,
                self._vocab,
                self._ct_postings,
                self._ct_vocab,
                self._scope_chunks,
                self._types_by_node_id,
            )

    def _build_index(self) -> None:
        # Single streaming pass. The old build retained a Counter per
        # doc (~26k dicts) AND duplicate Python-list postings, peaking
        # several hundred MB over the graph itself and OOM-killing
        # Core on the 1GB container after PR #168 (restart loop,
        # gateway up / core unreachable). Now each doc's Counter is
        # folded straight into compact array('i')/array('H') postings
        # and dropped; meta/scope/votes are built in the same pass.
        docs: list[tuple[Node, None, int]] = []
        total = 0
        raw: dict[str, tuple[array, array]] = {}
        ct_raw: dict[str, array] = {}
        votes: dict[str, Counter] = {}
        _ct_cache: dict[str, str] = {}
        _tt_cache: dict[frozenset, frozenset] = {}
        _st_cache: dict[frozenset, frozenset] = {}
        self._meta = []
        scope: dict[tuple, list[tuple[int, Node]]] = {}
        seen_by_scope: dict[tuple, set] = {}
        # Audit: Example/Exercise/Formula nodes mostly carry no text;
        # content lives in linked Chunk. Do NOT index duplicate full-text
        # docs (OOM on 1GB); tag linked chunk doc with type instead.
        _types_by_chunk: dict[str, set] = {}
        for _n in self.store.all_nodes():
            if _n.type in ("Example", "Exercise", "Formula"):
                _cid = str(_n.properties.get("chunk_node_id") or "")
                if _cid:
                    _types_by_chunk.setdefault(_cid, set()).add(_n.type.lower())
        _shared_types: dict[frozenset, frozenset] = {}
        self._types_by_node_id = {
            cid: _shared_types.setdefault(frozenset(ts), frozenset(ts))
            for cid, ts in _types_by_chunk.items()
        }
        for node in self.store.all_nodes():
            if node.type not in SEED_TYPES:
                continue
            if (
                node.type in ("Example", "Exercise", "Formula")
                and str(node.properties.get("chunk_node_id") or "") in _types_by_chunk
            ):
                continue  # represented by linked chunk doc, tagged below
            props = node.properties
            if props.get("is_toc") or props.get("is_front_matter") or props.get("is_answer_key"):
                continue  # TOC/answer-key chunks polluted chapter summary
            headings = extract_headings(str(props.get("text", "")))
            # Index every addressable coordinate a student may ask by:
            # book, subject, chapter number+title, printed page, section/
            # subsection headings (repeated = field boost), exercise and
            # question numbers present in the chunk.
            qnos = " ".join(
                f"question {m} প্রশ্ন {m}"
                for m in re.findall(
                    r"(?:^|[\n\s])([০-৯0-9]{1,2})\s*[।\.:)]\s", str(props.get("text", ""))
                )[:12]
            )
            text = " ".join(
                str(x)
                for x in (
                    node.name,
                    props.get("book_name", ""),
                    props.get("subject", ""),
                    props.get("topic", ""),
                    props.get("chapter_title_clean") or props.get("chapter_title", ""),
                    props.get("chapter_title_clean") or props.get("chapter_title", ""),
                    props.get("chapter_title_clean") or props.get("chapter_title", ""),
                    _translit_variants(
                        str(props.get("chapter_title_clean") or props.get("chapter_title", ""))
                    ),
                    _translit_variants(
                        str(props.get("chapter_title_clean") or props.get("chapter_title", ""))
                    ),
                    str(props.get("subsection_title", "")) * 1,
                    " ".join([str(props.get("subsection_title", ""))] * 3),
                    _translit_variants(str(props.get("subsection_title", ""))),
                    str(props.get("subsection_id", "")),
                    " ".join([str(props.get("subsection_id", ""))] * 2),
                    (
                        f"subsection {props.get('subsection_id')} section {props.get('subsection_id')}"
                        if props.get("subsection_id")
                        else ""
                    ),
                    str(props.get("exercise_kind", "")),
                    " ".join(str(h) for h in (props.get("heading_texts") or [])),
                    (
                        f"onushiloni {props.get('exercise_id')} exercise {props.get('exercise_id')} "
                        f"অনুশীলনী {props.get('exercise_id')}"
                        if props.get("exercise_id")
                        else ""
                    ),
                    " ".join(
                        f"question {n} প্রশ্ন {n} {n} no"
                        for n in (props.get("question_numbers") or [])
                    ),
                    # Both span pages always (the old conditional
                    # dropped true_page_end for untagged chunks, so
                    # an end-page ask could not BM25-match them),
                    # plus the linked typed-node kind repeated as a
                    # field boost: this chunk is the Example/
                    # Exercise/Formula node's indexed text.
                    f"page {props.get('true_page_start', '')} পৃষ্ঠা {props.get('true_page_start', '')} "
                    f"page {props.get('true_page_end', '')} পৃষ্ঠা {props.get('true_page_end', '')}",
                    " ".join(
                        phrase
                        for t in sorted(_types_by_chunk.get(node.id, ()))
                        for phrase in [_TYPE_PHRASES[t]] * 3
                    ),
                    # Effective chapter / unit / lesson / header pages:
                    # bucket chapter_number and offset printed_page are
                    # not coordinates a student can ask by.
                    f"chapter {effective_chapter(props) or ''} অধ্যায় {effective_chapter(props) or ''}",
                    f"unit {unit_lesson_of(props)[0] or ''} lesson {unit_lesson_of(props)[1] or ''}",
                    " ".join(
                        f"page {h} পৃষ্ঠা {h}" for h in _header_pages(str(props.get("text", "")))[:3]
                    ),
                    f"page {props.get('printed_page', '')} পৃষ্ঠা {props.get('printed_page', '')}",
                    " ".join(headings * 3),
                    qnos,
                    props.get("text", ""),
                    props.get("formula", ""),
                )
            )
            counts = Counter(_tokens(text))
            if not counts:
                continue
            idx = len(docs)
            length = sum(counts.values())
            docs.append((node, None, length))
            total += length
            for token, tf in counts.items():
                entry = raw.get(token)
                if entry is None:
                    entry = raw[token] = (array("i"), array("H"))
                entry[0].append(idx)
                entry[1].append(min(tf, 65535))
            del counts, text
            # Per-node metadata (was a second pass) + per-book
            # printed_page offset by header vote (audit: offset -4 in
            # 50/59 Bangla books, 68.4% of chunks).
            _ct = str(props.get("chapter_title_clean") or props.get("chapter_title", ""))
            _st = str(props.get("subsection_title", ""))
            title_text = " ".join(
                [
                    _ct,
                    _translit_variants(_ct),
                    _st,
                    _translit_variants(_st),
                    str(props.get("topic", "")),
                    " ".join(headings),
                ]
            )
            headers = _header_pages(str(props.get("text", "")))
            ct_text = _fold((_ct + " " + _translit_variants(_ct)).lower())
            ct_text = _ct_cache.setdefault(ct_text, ct_text)
            tt = frozenset(_tokens(title_text))
            tt = _tt_cache.setdefault(tt, tt)
            st = frozenset(_tokens(_st + " " + _translit_variants(_st)))
            st = _st_cache.setdefault(st, st)
            self._meta.append((ct_text, tt, st))
            for token in set(_tokens(ct_text)):
                ct_entry = ct_raw.get(token)
                if ct_entry is None:
                    ct_entry = ct_raw[token] = array("i")
                ct_entry.append(idx)
            stored = _as_int(props.get("printed_page"))
            book = str(props.get("book_id") or props.get("book_name") or "")
            if stored is not None and book:
                for h in headers:
                    if abs(h - stored) <= 12:
                        votes.setdefault(book, Counter())[h - stored] += 1
            # Structured-search scope pools, deduped exactly as the old
            # per-query scan deduped (first chunk per text prefix wins,
            # index order preserved).
            if node.type == "Chunk" and props.get("text"):
                key = (_as_int(props.get("class_level")), str(props.get("subject") or "").lower())
                seen = seen_by_scope.setdefault(key, set())
                text_key = hash(str(props.get("text", ""))[:400])
                # A typed-node chunk must survive dedupe even when
                # an earlier chunk shares its text prefix, or the
                # example/exercise tag is lost to structured search.
                if text_key not in seen or node.id in self._types_by_node_id:
                    seen.add(text_key)
                    scope.setdefault(key, []).append((idx, node))
        del _types_by_chunk, _ct_cache, _tt_cache, _st_cache, seen_by_scope
        self._index = docs
        self._avg_len = (total / len(docs)) if docs else 1.0
        self._page_offset = {}
        for book, counter in votes.items():
            off, cnt = counter.most_common(1)[0]
            if cnt >= 5 and cnt >= 0.5 * sum(counter.values()):
                self._page_offset[book] = off
        del votes
        # Concatenate per-token array postings in sorted-vocab order,
        # freeing each token's arrays as it is copied.
        self._vocab = sorted(raw)
        self._postings = {}
        posting_docs = array("i")
        posting_tf = array("H")
        starts = array("i")
        for i, token in enumerate(self._vocab):
            doc_arr, tf_arr = raw.pop(token)
            starts.append(len(posting_docs))
            posting_docs.extend(doc_arr)
            posting_tf.extend(tf_arr)
            self._postings[token] = i
        starts.append(len(posting_docs))
        self._posting_starts = starts
        self._posting_docs, self._posting_tf = posting_docs, posting_tf
        del raw
        # Chapter-title substring-boost candidates.
        self._ct_vocab = sorted(ct_raw)
        self._ct_postings = ct_raw
        self._scope_chunks = scope
        # Return the build peak to the OS; otherwise RSS stays at the
        # transient high-water mark.
        try:
            import ctypes
            import gc

            gc.collect()
            ctypes.CDLL("libc.so.6").malloc_trim(0)
        except Exception as _exc:
            logging.getLogger(__name__).debug("suppressed: %s", _exc)

    def _posting_range(self, token: str) -> tuple[int, int] | None:
        i = self._postings.get(token)
        if i is None:
            return None
        return self._posting_starts[i], self._posting_starts[i + 1]

    def _expanded_tokens(self, token: str) -> list[str]:
        """Vocab tokens prefix-related to token under the exact
        stemming/title rules: len(v) >= 4, |len diff| <= 3, and one
        is a prefix of the other. Sorted-vocab bisect finds the
        startswith range; prefix-of-token variants are dict lookups.
        """
        out = []
        vocab = self._vocab
        i = bisect.bisect_left(vocab, token)
        while i < len(vocab) and vocab[i].startswith(token):
            v = vocab[i]
            if v != token and len(v) >= 4 and len(v) - len(token) <= 3:
                out.append(v)
            i += 1
        for k in range(max(4, len(token) - 3), len(token)):
            v = token[:k]
            if v in self._postings:
                out.append(v)
        return out

    def _scope_pool(self, cls: Any, subj: Any) -> list[Node]:
        """Deduped Chunk pool for a structured search, identical set
        and order to filtering the whole index by class/subject."""
        if cls is not None and subj:
            return [n for _i, n in self._scope_chunks.get((cls, subj.lower()), [])]
        merged: list[tuple[int, Node]] = []
        for (c, skey), pool in self._scope_chunks.items():
            if cls is not None and c != cls:
                continue
            if subj and skey != subj.lower():
                continue
            merged.extend(pool)
        merged.sort(key=lambda item: item[0])
        # Cross-scope dedupe matches the old scan (first text wins).
        seen = set()
        out = []
        for _i, node in merged:
            text_key = hash(str(node.properties.get("text", ""))[:400])
            if text_key in seen:
                continue
            seen.add(text_key)
            out.append(node)
        return out

    def _seed_scores(
        self,
        query: str,
        class_level: int | None,
        subject: str | None,
        book_name: str | None,
        chapter_number: int | None,
        language: str | None = None,
    ) -> list[tuple[Node, float]]:
        self._ensure_index()
        from rag.query_normalizer import normalize_query

        q_tokens = _tokens(normalize_query(query))
        if not q_tokens or not self._index:
            return []
        n_docs = len(self._index)
        qset = [t for t in q_tokens if len(t) >= 3 and not t.isdigit()]
        bigrams = [" ".join(qset[k : k + 2]) for k in range(len(qset) - 1)]
        _is_summary = bool(_SUMMARY_RE.search(query))
        _is_solve = bool(_SOLVE_RE.search(query))
        _want_type = _wanted_node_type(query)
        # Inverted-index candidate generation. A doc can only score
        # > 0 via (a) an exact query-token posting, (b) a prefix-
        # stemmed posting (Bangla suffix: পিথাগোরাস matches
        # পিথাগোরাসের; length guard stops পদ -> পদার্থ), (c) a
        # title/subsection token match -- title tokens are a subset
        # of the indexed text, so (a)/(b) with the title rule's
        # len>=3 threshold already cover them -- or (d) a chapter-
        # title substring (exact phrase / long token) with no token
        # match, covered by the ct-vocab substring scan. Scoring
        # below is byte-for-byte the old full-scan arithmetic, run
        # only over candidates in original index order (stable
        # tie-breaking preserved).
        candidates: set[int] = set()
        # distinct token -> {doc_idx: (tf, df)} replicating the old
        # per-doc exact/stem tf and df exactly.
        token_maps: dict[str, dict[int, tuple[int, int]]] = {}
        for token in dict.fromkeys(q_tokens):
            _exact_range = self._posting_range(token)
            df_token = (_exact_range[1] - _exact_range[0]) if _exact_range else 0
            tf_map: dict[int, tuple[int, int]] = {}
            if len(token) >= 4:
                for v in self._expanded_tokens(token):
                    start, end = self._posting_range(v) or (0, 0)
                    df_v = end - start
                    for pos in range(start, end):
                        doc_idx = self._posting_docs[pos]
                        prev = tf_map.get(doc_idx)
                        if prev is None:
                            tf_map[doc_idx] = (self._posting_tf[pos], max(df_token, df_v))
                        else:
                            tf_map[doc_idx] = (prev[0] + self._posting_tf[pos], max(prev[1], df_v))
            elif len(token) == 3:
                # No BM25 stemming below len 4, but title-token hits
                # use len>=3: expanded docs are candidates only.
                for v in self._expanded_tokens(token):
                    start, end = self._posting_range(v) or (0, 0)
                    candidates.update(self._posting_docs[start:end])
            exact = self._posting_range(token)
            if exact is not None:
                start, end = exact
                for pos in range(start, end):
                    # Exact tf wins outright: no stemming added.
                    tf_map[self._posting_docs[pos]] = (self._posting_tf[pos], df_token)
            token_maps[token] = tf_map
            candidates.update(tf_map)
        for token in dict.fromkeys(qset):
            for ct_token in self._ct_vocab:
                if token in ct_token:
                    candidates.update(self._ct_postings[ct_token])
        scored = []
        for doc_idx in sorted(candidates):
            node, _counts, length = self._index[doc_idx]
            if not _in_scope(
                node.properties, class_level, subject, book_name, chapter_number, language
            ):
                continue
            score = 0.0
            for token in q_tokens:
                hit = token_maps[token].get(doc_idx)
                if not hit:
                    continue
                tf, df = hit
                idf = math.log(1 + (n_docs - df + 0.5) / (df + 0.5))
                score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * length / self._avg_len))
            # Chapter-name / subsection fuzzy match: title+heading tokens
            # overlapping the query (prefix-tolerant for Bangla suffixes
            # and OCR drift) outweigh body BM25, which generic page-
            # bucket titles and long chunks otherwise dilute.
            _ct_text, title_tokens, _st_toks = (
                self._meta[doc_idx] if doc_idx < len(self._meta) else ("", frozenset(), frozenset())
            )
            # Exact chapter-name phrase in title/topic/heading/body
            # heading line: ordinal-only chapter_title metadata (e.g.
            # পঞ্চম অধ্যায়) hides real titles like সালোকসংশ্লেষণ /
            # ভৌত রাশি এবং তাদের পরিমাপ inside chunk text.
            # Phrase boost only in title/headings, not anywhere in the
            # body: a bigram mentioned in passing in another chapter
            # previously outranked the chapter that teaches it.
            # Chapter-title-only for exact phrase/long-token boost:
            # boundary chunks labelled Pattern contain Munafa headings
            # and previously outranked the Munafa chapter itself.
            title_low = _ct_text
            if any(len(b) >= 6 and b in title_low for b in bigrams):
                score += 8.0  # exact chapter-name phrase
            elif any(len(t) >= 6 and t in title_low for t in qset):
                score += 6.0  # exact long title token (সালোকসংশ্লেষণ/munafa)
            if qset and _st_toks:
                _sh = sum(1 for t in qset if t in _st_toks)
                if _sh:
                    score += 7.0 * _sh / len(qset)  # named subsection heading
            if qset and title_tokens:
                hits = sum(
                    1
                    for t in qset
                    if any(
                        tt == t
                        or (
                            len(tt) >= 4
                            and abs(len(tt) - len(t)) <= 3
                            and (tt.startswith(t) or t.startswith(tt))
                        )
                        for tt in title_tokens
                    )
                )
                if hits:
                    score += 5.0 * hits / len(qset)
                    if hits == len(qset):
                        score += 1.5  # full chapter-name match
            if score > 0:
                _p = node.properties
                if _is_summary:
                    if _p.get("is_chapter_opener"):
                        score += 3.0
                    if (
                        _p.get("content_type") == "exercise_question"
                        or _p.get("question_type") in ("mcq", "creative")
                        or _p.get("exercise_id")
                    ):
                        score *= 0.3  # summary wants chapter body, not questions
                if _is_solve and (
                    _p.get("exercise_id") or _p.get("content_type") == "exercise_question"
                ):
                    score += 2.0
                if _want_type:
                    _doc_types = self._types_by_node_id.get(node.id, ())
                    if _want_type in _doc_types:
                        score += 3.0  # linked Example/Exercise/Formula chunk
                    elif _doc_types:
                        score -= 1.0  # typed, but the other kind
                scored.append((node, score / (score + 0.5)))
        scored.sort(key=lambda item: -item[1])
        return scored

    def _pool_language(self, requested: str | None, class_level: Any, subject: Any) -> str | None:
        """Effective hard-filter language for the (class, subject)
        chunk pool, pool-existence fallback included. No subject
        -> no filter (see module note above)."""
        if not requested or not subject:
            return None
        self._ensure_index()
        cls = 9 if class_level == 10 else class_level
        pool = self._scope_pool(cls, subject)
        if not pool and cls is not None:
            pool = self._scope_pool(None, subject)
        return effective_pool_language(requested, {node_language(n.properties) for n in pool})

    def _structured_search(
        self,
        intent: Any,
        class_level: Any,
        subject: Any,
        top_k: Any,
        query: str = "",
        language: str | None = None,
    ) -> Any:
        """Deterministic exercise/page lookup over Chunk nodes.

        Chapter metadata in the graph is shifted at chapter boundaries
        (e.g. Class-8 Math ch.9 Pythagoras chunks are labelled chapter 8,
        its exercise chapter 9), so chapter is a boost, not a hard filter.
        Class + subject are hard filters; text signals (exercise label,
        section, problem heading, printed page header) decide ranking.
        Neighbouring chunks (same book, adjacent printed_page) are added
        so a problem split across chunks is complete.
        """
        self._ensure_index()
        cls = intent.class_level or class_level
        if cls == 10:
            cls = 9  # NCTB 9-10 books stored as class 9
        subj, cls = resolve_scope(intent.subject or subject, cls)
        # Prebuilt (class, subject) pool: identical deduped set and
        # order to the old full-index filter, without scanning all
        # seed docs (and hashing every chunk text) per query.
        chunks = self._scope_pool(cls, subj)
        if not chunks:
            return []
        # Language hard filter with pool-existence fallback. The
        # page-neighbour expansion below is built from this filtered
        # pool, so neighbours stay in the same book language.
        _lang = (
            effective_pool_language(language, {node_language(n.properties) for n in chunks})
            if subj
            else None
        )
        if _lang:
            chunks = [n for n in chunks if node_language(n.properties) == _lang]
            if not chunks:
                return []
        # "example/exercise/formula on page N": the typed node's
        # linked chunk, not any chunk that happens to share the page.
        _want_type = _wanted_node_type(query)
        # Topic named beside a chapter coordinate ("chapter 2
        # subset"): the topic may live in another chapter. Score
        # topic-bearing chunks deterministically so the correct
        # chapter enters context/chips; chapter metadata alone
        # returned only the named (wrong) chapter. Chapter-number-
        # only asks have no topic tokens and are unchanged.
        _topic_tokens = (
            query_topic_tokens(query) if intent.kind in ("chapter", "subsection") else set()
        )
        # Anchor: page of the exercise/section heading; problems follow it.
        anchor = None
        if intent.kind == "exercise" and intent.chapter:
            a = intent.chapter
            b = int(intent.section.split(".")[1]) if intent.section else 1
            pats = [
                rf"অনুশীলন[ীি]\s*(?:{_bn(a)}|{a})\s*\.\s*(?:{_bn(b)}|{b})",
                rf"(?:^|[\n\s])(?:{_bn(a)}|{a})\s*\.\s*(?:{_bn(b)}|{b})\s",
            ]
            pages = [
                _as_int(n.properties.get("printed_page"))
                for n in chunks
                if any(re.search(pat, str(n.properties.get("text", ""))) for pat in pats)
                and abs((effective_chapter(n.properties) or a) - a) <= 1
            ]
            pages_int: list[int] = [x for x in pages if x is not None]
            if pages_int and intent.problem_no:
                _prob_pat = _problem_pattern(intent.problem_no)
                _prob_pages: list[int] = sorted(
                    cast(int, _as_int(n.properties.get("printed_page")))
                    for n in chunks
                    if _as_int(n.properties.get("printed_page")) is not None
                    and _prob_pat.search(str(n.properties.get("text", "")))
                )

                def _density(pg: Any) -> Any:
                    return bisect.bisect_right(_prob_pages, pg + 10) - bisect.bisect_left(
                        _prob_pages, pg
                    )

                anchor = max(sorted(set(pages_int)), key=_density)
            elif pages_int:
                anchor = min(pages_int)
        scored = []
        for node in chunks:
            props = node.properties
            text = str(props.get("text", ""))
            score = 0.0
            if intent.kind == "page" and intent.page:
                page = _as_int(props.get("printed_page"))
                _true = _as_int(props.get("true_page_start"))
                _off = self._page_offset.get(
                    str(props.get("book_id") or props.get("book_name") or ""), 0
                )
                _eff = (
                    _true
                    if _true is not None
                    else (page + _off if page is not None and _off else page)
                )
                _end = _as_int(props.get("true_page_end"))
                if _end is None and _eff is not None and page is not None:
                    _end = _eff  # unknown span: single page only
                # Audit page drift: 1,997/2,099 failures were -1 --
                # the chunk spans the end of page N-1 into page N.
                # Exact when the asked page is inside the chunk span.
                if _eff is not None and _end is not None and _eff <= intent.page <= _end:
                    score += 120  # exact student (true printed) page
                elif (
                    _eff is not None
                    and _end is not None
                    and min(abs(_eff - intent.page), abs(_end - intent.page)) == 1
                ):
                    score += 20
                elif (
                    _eff is not None
                    and _end is not None
                    and min(abs(_eff - intent.page), abs(_end - intent.page)) == 2
                ):
                    score += 5
                if _actual_page_in_text(text, intent.page):
                    score += 40  # running-header corroboration
                if _want_type:
                    _doc_types = self._types_by_node_id.get(node.id, ())
                    if _want_type in _doc_types:
                        # Below exact-span 120 so a typed neighbour
                        # never beats the exact asked page, above
                        # neighbour 20 so it ranks next as context.
                        score += 70
                    elif _doc_types:
                        score -= 25  # typed, but the other kind
                if intent.chapter is not None:
                    _meta_ch = effective_chapter(props)
                    if _meta_ch == intent.chapter:
                        score += 90  # asked chapter's page, not any chapter's
                    elif _meta_ch is not None and abs(_meta_ch - intent.chapter) == 1:
                        score += 10  # boundary-labelled chunk
                    elif _meta_ch is not None:
                        score -= 160  # wrong chapter (audit: ch11 for ch1)
                # Stored printed_page is offset (-4 in most books):
                # matching it alone is the WRONG page, never boost it
                # when true/offset page disagrees (audit page 2/5).
            else:
                # Effective ordinal chapter, not bucket id. Still a
                # boost, not a hard filter: exercise chunks are often
                # labelled with the following chapter (simulation:
                # 16/25 exercise chunks' chapter != exercise chapter).
                meta_ch = effective_chapter(props)
                if intent.chapter is not None:
                    if meta_ch == intent.chapter:
                        score += (
                            80
                            if intent.kind == "chapter"
                            else 60
                            if intent.kind == "subsection"
                            else 30
                        )
                    elif meta_ch is not None and abs(meta_ch - intent.chapter) == 1:
                        score += 12  # boundary shift in graph metadata
                    elif meta_ch is not None:
                        score -= 70  # far chapter: answer-key / other chapter
                if _topic_tokens:
                    _th = topic_hit_count(
                        _topic_tokens,
                        text,
                        str(props.get("chapter_title") or ""),
                        str(props.get("subsection_title") or ""),
                        str(props.get("topic") or ""),
                    )
                    if _th:
                        # Outweigh named-chapter opener boost (80+60):
                        # topic evidence decides the real chapter.
                        score += 160 + 40 * (_th - 1)
                if intent.kind == "chapter":
                    # Overview: chapter opening/headings, not exercises.
                    if extract_headings(text):
                        score += 20
                    if any(h in text for h in ("সৃজনশীল প্রশ্ন", "নমুনা প্রশ্ন", "উত্তরমালা")):
                        score -= 40
                    if props.get("content_type") == "exercise_question":
                        score -= 30
                if intent.section:
                    a, b = intent.section.split(".")
                    if re.search(
                        rf"অনুশীলন[ীি]\s*(?:{_bn(int(a))}|{a})\s*\.\s*(?:{_bn(int(b))}|{b})", text
                    ):
                        score += 80
                    elif re.search(
                        rf"(?:^|[\n\s])(?:{_bn(int(a))}|{a})\s*\.\s*(?:{_bn(int(b))}|{b})\s", text
                    ):
                        score += 45
                elif intent.chapter is not None and re.search(
                    rf"অনুশীলন[ীি]\s*(?:{_bn(intent.chapter)}|{intent.chapter})(?:\s|\.|\n)", text
                ):
                    score += 60
                # Non-math books label questions নমুনা/সৃজনশীল/কর্ম-অনুশীলন,
                # and X.Y is often a section heading, not অনুশীলনী X.Y.
                if intent.kind == "exercise" and any(
                    h in text
                    for h in (
                        "নমুনা প্রশ্ন",
                        "সৃজনশীল প্রশ্ন",
                        "কর্ম-অনুশীলন",
                        "কর্ম অনুশীলন",
                        "অনুশীলনী",
                        "অনুশীলন",
                    )
                ):
                    score += 35
                # English For Today / Grammar: Activity/Exercise/Task
                # headings, lettered questions (A./B.), Unit/Lesson in
                # chapter_title (chapter_number is a sequence id there,
                # not the unit number -- do not trust it for English).
                if subj in ("english", "english_grammar"):
                    if re.search(r"(?i)\b(activity|exercise|task|pair work|group work)\b", text):
                        score += 45
                    _unit, _lesson = unit_lesson_of(props)
                    if intent.unit is not None:
                        if _unit == intent.unit:
                            score += 80
                        elif re.search(
                            rf"(?i)\bunit\s*(?:{intent.unit}|{_bn(intent.unit)})\b",
                            text + " " + str(props.get("chapter_title", "")),
                        ):
                            score += 60
                    if intent.lesson is not None:
                        if _lesson == intent.lesson:
                            score += 80
                        elif re.search(
                            rf"(?i)\blesson\s*(?:{intent.lesson}|{_bn(intent.lesson)})\b",
                            text + " " + str(props.get("chapter_title", "")),
                        ):
                            score += 60
                    if intent.part and re.search(
                        rf"(?i)\b(?:unit|lesson)\s*(?:{intent.part}|{_bn(intent.part)})\b",
                        text + " " + str(props.get("chapter_title", "")),
                    ):
                        score += 80
                    if intent.problem_no and re.search(
                        rf"(?im)^\s*(?:{intent.problem_no}[.)]|{chr(64 + intent.problem_no) if intent.problem_no <= 26 else ''}[.)])\s",
                        text,
                    ):
                        score += 50
                if intent.section and re.search(
                    rf"(?:^|[\n\s]){re.escape(intent.section)}\s+\S", text
                ):
                    score += 45  # section X.Y heading present (physics/economics)
                if getattr(intent, "part", None):
                    if re.search(
                        rf"(?:পাঠ|path|lesson|unit|part|অংশ)\s*[-–]?\s*(?:{_bn(intent.part)}|{intent.part})\b",
                        text,
                        re.I,
                    ):
                        score += 70
                # Chapter-name query tokens in title/headings
                _title = str(props.get("chapter_title", ""))
                if _title and len(_title) > 3 and _title in text:
                    score += 5
                if intent.problem_no:
                    _pm = _problem_pattern(intent.problem_no).search(text)
                    if _pm and re.search(
                        r"অনুশীলন[ীি]", text[max(0, _pm.start() - 600) : _pm.start()]
                    ):
                        score += 40
                    if _pm:
                        score += 70
                        # Sequence context: neighbours in problem list
                        if _problem_pattern(intent.problem_no - 1).search(text):
                            score += 8
                        if _problem_pattern(intent.problem_no + 1).search(text):
                            score += 8
                        _prev = (
                            _problem_pattern(intent.problem_no - 1).search(text)
                            if intent.problem_no > 1
                            else None
                        )
                        if _prev and _prev.start() < _pm.start():
                            score += 25  # ordered problem list in this chunk
                    # Sample/creative section repeats problem numbers;
                    # the main exercise comes first in the book.
                    head = text.split(_bn(intent.problem_no) + "।")[0]
                    if "সৃজনশীল" in head or "নমুনা প্রশ্ন" in head:
                        score += 10
                if anchor is not None:
                    pg = _as_int(props.get("printed_page"))
                    if pg is not None:
                        score += (
                            max(0, 60 - 8 * (pg - anchor)) if anchor <= pg <= anchor + 10 else -70
                        )
                if "উত্তরমালা" in text or "উত্তরমালা" in str(props.get("chapter_title", "")):
                    score -= 80
                if props.get("is_answer_key"):
                    score -= 100
                if _want_type:
                    _doc_types = self._types_by_node_id.get(node.id, ())
                    if _want_type in _doc_types:
                        score += 40  # linked typed-node chunk
                    elif _doc_types:
                        score -= 15
                # Graph v6 identity fields (were ignored: exercise 1/10)
                _exid = str(props.get("exercise_id") or "")
                if intent.kind == "exercise" and _exid:
                    if intent.section and _exid == intent.section:
                        score += 130
                    elif intent.chapter is not None and _exid.split(".")[0] == str(intent.chapter):
                        score += 70
                    elif intent.chapter is not None:
                        score -= 60  # another chapter's exercise
                    else:
                        score += 35
                _qnums = props.get("question_numbers") or []
                if intent.problem_no and intent.problem_no in _qnums:
                    score += 90
                _sid = str(props.get("subsection_id") or "")
                if intent.section and _sid == intent.section:
                    score += 140  # exact v6 subsection_id coordinate
                elif intent.section and _sid.startswith(intent.section + "."):
                    score += 80
                if getattr(intent, "part", None):
                    if _sid in (f"পাঠ-{intent.part}", f"path-{intent.part}", f"পাঠ {intent.part}"):
                        score += 140  # exact v6 পাঠ-N subsection_id
                    elif re.match(r"(?:পাঠ|path)-\d+$", _sid):
                        score -= 60  # a different পাঠ of the chapter
                if intent.kind == "subsection":
                    if props.get("subsection_title"):
                        score += 15
                    if _sid in ("chapter-main", "front-matter") or _sid.startswith("chapter-main"):
                        score -= 60  # unheaded fallback, not the asked heading
                    if props.get("exercise_kind") in ("mcq", "creative"):
                        score -= 40
                    if props.get("content_type") == "exercise_question":
                        score -= 30
                _ek = str(props.get("exercise_kind") or "")
                _want_ek = getattr(intent, "exercise_kind", None)
                if intent.kind == "exercise" and _want_ek:
                    if _ek == _want_ek or {_ek, _want_ek} <= {"onushiloni", "exercise"}:
                        score += 90
                    elif _ek:
                        score -= 45  # same numbers, wrong exercise kind
                elif intent.kind == "exercise" and _ek == "onushiloni":
                    score += 25  # default exercise = অনুশীলনী
                elif intent.kind == "exercise" and _ek in ("mcq", "creative"):
                    score -= 15  # unasked MCQ/creative sets repeat numbers
                if intent.kind == "chapter" and props.get("is_chapter_opener"):
                    score += 60
                if props.get("content_type") == "exercise_question":
                    score += 10
                # Graph v4 question_type metadata.
                _qt = props.get("question_type")
                if getattr(intent, "question_type", None):
                    score += 40 if _qt == intent.question_type else -25 if _qt else 0
                elif _qt == "exercise":
                    score += 15
                elif _qt == "creative":
                    score -= 25  # unasked creative sets repeat problem numbers
                elif _qt == "mcq" and intent.kind == "exercise":
                    score -= 15  # MCQ sets repeat problem numbers
                for lab in re.finditer(r"অনুশীলন[ীি]\s*([০-৯0-9]+)\s*\.\s*([০-৯0-9]+)", text):
                    la = int(lab.group(1).translate(_BN_DIGITS))
                    lb = int(lab.group(2).translate(_BN_DIGITS))
                    if intent.chapter and la == intent.chapter:
                        score += 35 if lb == 1 else -20 * (lb - 1)
                    elif intent.chapter:
                        score -= 60  # another chapter's exercise
            if score > 0:
                scored.append((node, score))
        if not scored:
            return []
        scored.sort(key=lambda x: (-x[1], _as_int(x[0].properties.get("printed_page")) or 0))
        # Keep only chunks near the best score / same chapter area, then
        # add page neighbours of the top hits for completeness.
        best = scored[0][1]
        chosen: dict[str, tuple[Node, float]] = {}
        for node, score in scored:
            if score < best - 70 or len(chosen) >= 8:
                continue
            if intent.kind == "subsection" and (intent.section or intent.part):
                _sid = str(node.properties.get("subsection_id") or "")
                _sub_ok = bool(
                    (intent.section and _sid == intent.section)
                    or (
                        intent.part
                        and _sid
                        in (f"পাঠ-{intent.part}", f"path-{intent.part}", f"পাঠ {intent.part}")
                    )
                    or (
                        intent.part
                        and re.search(
                            rf"(?:পাঠ|path|part|অংশ)\s*[-–]?\s*(?:{_bn(intent.part)}|{intent.part})\b",
                            str(node.properties.get("text", "")),
                            re.I,
                        )
                    )
                    or (
                        intent.section
                        and re.search(
                            rf"(?:^|[\n\s]){re.escape(intent.section)}\s+\S",
                            str(node.properties.get("text", "")),
                        )
                    )
                )
                if not _sub_ok:
                    continue
            if (
                intent.kind == "exercise"
                and intent.problem_no
                and not (
                    intent.problem_no in (node.properties.get("question_numbers") or [])
                    or (
                        intent.section
                        and str(node.properties.get("exercise_id") or "") == intent.section
                    )
                    or _problem_pattern(intent.problem_no).search(
                        str(node.properties.get("text", ""))
                    )
                    or (
                        getattr(intent, "problem_letter", None)
                        and re.search(
                            rf"(?im)^\s*{intent.problem_letter}[.)]\s",
                            str(node.properties.get("text", "")),
                        )
                    )
                )
            ):
                continue
            chosen[node.id] = (node, score)
        if not chosen and scored:
            # Never substitute a different exercise/question: if the
            # requested problem number is absent, fall through to
            # lexical search (honest not-found) instead of presenting
            # another question as the requested one.
            if (intent.kind == "exercise" and intent.problem_no) or (
                intent.kind == "subsection" and (intent.section or intent.part)
            ):
                return []
            chosen[scored[0][0].id] = scored[0]
        if intent.chapter is not None and intent.kind in ("chapter", "page", "subsection"):
            _exact_ch = [
                n for n, _s in chosen.values() if effective_chapter(n.properties) == intent.chapter
            ]
            if _exact_ch:
                chosen = {
                    nid: (n, s)
                    for nid, (n, s) in chosen.items()
                    if effective_chapter(n.properties) is None
                    or abs(effective_chapter(n.properties) - intent.chapter) <= 1
                }
        by_book_page: dict[Any, Any] = {}
        for node in chunks:
            by_book_page.setdefault(
                (node.properties.get("book_id"), _as_int(node.properties.get("printed_page"))), []
            ).append(node)
        for node, score in list(chosen.values())[:3]:
            page = _as_int(node.properties.get("printed_page"))
            if page is None:
                continue
            for delta in (0, -1, 1):
                for nb in by_book_page.get((node.properties.get("book_id"), page + delta), []):
                    if nb.id not in chosen:
                        chosen[nb.id] = (nb, min(score - 80, best - 80))
        ranked = sorted(chosen.values(), key=lambda x: -x[1])[: max(top_k, 8)]
        if intent.kind in ("exercise", "page", "chapter"):
            ranked.sort(
                key=lambda x: (
                    _as_int(x[0].properties.get("true_page_start"))
                    or _as_int(x[0].properties.get("printed_page"))
                    or 0,
                    -x[1],
                )
            )
        _any_topic_hit = bool(_topic_tokens) and any(
            topic_hit_count(
                _topic_tokens,
                str(n.properties.get("text", "")),
                str(n.properties.get("chapter_title") or ""),
                str(n.properties.get("subsection_title") or ""),
            )
            for n, _s in ranked
        )
        out = []
        for node, score in ranked:
            is_neighbour = score <= best - 80
            # Never overwrite citation metadata with the requested
            # chapter/page: that fabricated exact chips contradicting
            # the answer ("page not found" beside a page chip).
            exact = False
            if intent.kind == "page" and intent.page:
                _tp = _as_int(node.properties.get("true_page_start"))
                _sp = _as_int(node.properties.get("printed_page"))
                _off2 = self._page_offset.get(
                    str(node.properties.get("book_id") or node.properties.get("book_name") or ""), 0
                )
                _eff2 = (
                    _tp if _tp is not None else (_sp + _off2 if _sp is not None and _off2 else _sp)
                )
                _end2 = _as_int(node.properties.get("true_page_end")) or _eff2
                exact = bool(
                    _eff2 is not None
                    and _end2 is not None
                    and _eff2 <= intent.page <= _end2
                    # Type named: only the linked typed
                    # chunk chips as exact, never a plain
                    # chunk sharing the page.
                    and (not _want_type or _want_type in self._types_by_node_id.get(node.id, ()))
                )
            elif intent.kind == "exercise" and not is_neighbour:
                # Exact chip only with corroborating context: the same
                # problem number repeats in every chapter/sample set,
                # so problem+meta-chapter alone fabricated wrong chips.
                _t = str(node.properties.get("text", ""))
                _pm = _problem_pattern(intent.problem_no).search(_t) if intent.problem_no else None
                _letter = bool(
                    getattr(intent, "problem_letter", None)
                    and re.search(rf"(?im)^\s*{intent.problem_letter}[.)]\s", _t)
                )
                _ctx = bool(
                    (
                        intent.section
                        and re.search(
                            rf"অনুশীলন[ীি]\s*(?:{_bn(int(intent.section.split('.')[0]))}|{intent.section.split('.')[0]})\s*\.\s*(?:{_bn(int(intent.section.split('.')[1]))}|{intent.section.split('.')[1]})",
                            _t,
                        )
                    )
                    or (
                        _pm
                        and re.search(
                            r"অনুশীলন[ীি]|সৃজনশীল|নমুনা প্রশ্ন|কর্ম[- ]অনুশীলন",
                            _t[max(0, _pm.start() - 800) : _pm.start()],
                        )
                    )
                    or (
                        _pm
                        and intent.problem_no
                        and intent.problem_no > 1
                        and _problem_pattern(intent.problem_no - 1).search(_t[: _pm.start()])
                    )
                    or (
                        subj in ("english", "english_grammar")
                        and (
                            (
                                intent.unit is not None
                                and unit_lesson_of(node.properties)[0] == intent.unit
                            )
                            or (
                                intent.lesson is not None
                                and unit_lesson_of(node.properties)[1] == intent.lesson
                            )
                            or re.search(r"(?i)\b(activity|exercise|task)\b", _t)
                        )
                    )
                )
                _ch = effective_chapter(node.properties)
                _v6_exact = bool(
                    (
                        intent.section
                        and str(node.properties.get("exercise_id") or "") == intent.section
                        and (
                            not intent.problem_no
                            or intent.problem_no in (node.properties.get("question_numbers") or [])
                        )
                    )
                    or (
                        intent.problem_no
                        and intent.problem_no in (node.properties.get("question_numbers") or [])
                        and node.properties.get("exercise_kind")
                        and (not intent.chapter or _ch is None or abs(_ch - intent.chapter) <= 1)
                    )
                )
                _ek = str(node.properties.get("exercise_kind") or "")
                _want_ek = getattr(intent, "exercise_kind", None)
                if (
                    _want_ek
                    and (_ek == _want_ek or {_ek, _want_ek} <= {"onushiloni", "exercise"})
                    and intent.problem_no
                    and intent.problem_no in (node.properties.get("question_numbers") or [])
                    and (not intent.chapter or _ch is None or abs(_ch - intent.chapter) <= 1)
                ):
                    _v6_exact = True
                exact = _v6_exact or bool(
                    (_pm or _letter)
                    and _ctx
                    and (not intent.chapter or _ch is None or abs(_ch - intent.chapter) <= 1)
                )
                if (
                    _want_ek
                    and _ek
                    and _ek != _want_ek
                    and not {_ek, _want_ek} <= {"onushiloni", "exercise"}
                ):
                    exact = False  # wrong kind must not chip as exact
            elif intent.kind == "subsection" and not is_neighbour:
                _sid = str(node.properties.get("subsection_id") or "")
                _ch = effective_chapter(node.properties)
                exact = bool(
                    (
                        (intent.section and _sid == intent.section)
                        or (
                            intent.part
                            and _sid
                            in (f"পাঠ-{intent.part}", f"path-{intent.part}", f"পাঠ {intent.part}")
                        )
                    )
                    and (not intent.chapter or _ch is None or abs(_ch - intent.chapter) <= 1)
                )
            elif intent.kind == "chapter" and not is_neighbour:
                if _any_topic_hit:
                    # Topic named: exact chip only from a chunk that
                    # actually teaches it (its chapter is the correct
                    # chapter, named or not) -- never the named
                    # chapter's opener when the topic lives elsewhere.
                    exact = bool(
                        topic_hit_count(
                            _topic_tokens,
                            str(node.properties.get("text", "")),
                            str(node.properties.get("chapter_title") or ""),
                            str(node.properties.get("subsection_title") or ""),
                        )
                    )
                else:
                    exact = bool(
                        intent.chapter is not None
                        and effective_chapter(node.properties) == intent.chapter
                    )
            conf = min(0.99, 0.55 + score / 300) if exact else min(0.62, 0.40 + score / 400)
            hit = _clean_hit(dict(node.properties), conf, f"graph:{intent.kind}")
            hit["exact_match"] = exact
            hit["match_score"] = score
            out.append(hit)
        out.sort(key=lambda h: (not h.get("exact_match"), -h.get("match_score", 0)))
        return out

    async def search(
        self,
        query: str,
        top_k: int = 6,
        class_level: int | None = None,
        subject: str | None = None,
        book_name: str | None = None,
        chapter_number: int | None = None,
        content_types: set[str] | None = None,
        language: str | None = None,
        medium: str | None = None,
        **_ignored: Any,
    ) -> list[dict[str, Any]]:
        if not self.enabled or self.store.is_empty():
            return []
        # Query-named/hinted subject wins over a stale caller subject
        # (audit: commerce/arts queries returned English/Bangla/Math).
        subject = detect_subject(query) or subject
        intent = parse_structured_intent(query)
        if intent is not None and intent.class_level is not None:
            class_level = intent.class_level
        # Graph v4: junior Agriculture/Home Science/Arts (6-8) and
        # Physical Education (6-9) exist, so do not bounce them to the
        # SSC book when the junior pool is present. The SSC fallback
        # in resolve_scope remains only for older (v3) graphs.
        if subject in _SSC_BOOK_ONLY and class_level in (6, 7, 8):
            if self._index is None:
                self._ensure_index()
            junior = bool(self._scope_chunks.get((class_level, subject)))
            if junior:
                subject, class_level = subject, class_level
            else:
                subject, class_level = resolve_scope(subject, class_level)
        else:
            subject, class_level = resolve_scope(subject, class_level)
        if subject in ("english", "english_grammar"):
            chapter_number = None  # sequence id, not a unit/chapter
        # Requested book language: explicit caller language/medium,
        # else a version phrase in the query itself. Effective
        # filter applies pool-existence fallback within the subject.
        requested_language = (
            normalize_language(language)
            or normalize_language(medium)
            or explicit_version_language(query)
        )
        pool_language = self._pool_language(requested_language, class_level, subject)
        structured_miss = False
        if intent is not None:
            hits = self._structured_search(
                intent, class_level, subject, top_k, query=query, language=requested_language
            )
            if hits:
                if intent.kind in ("page", "exercise", "subsection", "chapter") and not any(
                    h.get("exact_match") for h in hits
                ):
                    # Missing page/exercise in graph: neighbours are
                    # context only, never citation chips (honest gap).
                    for h in hits:
                        h["structured_miss"] = True
                return cast(list[dict[str, Any]], hits)
            # Exact exercise/page not found: lexical context may still
            # help the answer, but must not produce citation chips
            # presenting a different question/page as the requested one.
            structured_miss = intent.kind in ("exercise", "page", "subsection", "chapter")
        seeds = self._seed_scores(
            query, class_level, subject, book_name, chapter_number, pool_language
        )
        if not seeds and subject and detect_subject_with_strength(query)[1] == "topic":
            # Topic hint guessed wrong book -> empty pool. Relax subject,
            # suppress citation chips (structured_miss) on relaxed pass.
            # Keep the language filter: rescue stays in the same book
            # language (BV fallback included).
            seeds = self._seed_scores(
                query, class_level, None, book_name, chapter_number, pool_language
            )
            if seeds:
                subject = None
                structured_miss = True
        results: dict[str, dict[str, Any]] = {}
        seed_ids, seed_scores = [], []
        for node, score in seeds[: max(top_k * 4, 12)]:
            if score < self.relevance_floor:
                continue
            seed_ids.append(node.id)
            seed_scores.append(score)
            if node.type in RESULT_TYPES:
                props = dict(node.properties)
                if (
                    content_types
                    and props.get("content_type") not in content_types
                    and node.type.lower() not in content_types
                ):
                    continue
                cleaned = _clean_hit(props, score, "graph:lexical")
                cleaned["structured_miss"] = structured_miss
                if cleaned["chunk_id"] and cleaned["text"]:
                    results[cleaned["chunk_id"]] = cleaned
        if not seed_ids:
            return []
        try:
            neighbors = self.store.neighbors(seed_ids, EXPANSION_EDGES, hops=self.hops)
        except Exception:
            logger.exception("Graph expansion failed, returning seeds")
            neighbors = []
        base = max(seed_scores)
        _seed_score_by_id = dict(zip(seed_ids, seed_scores, strict=False))
        neighbors = neighbors[:24]  # cap: uncapped 2-hop displaced seeds
        for node, hop, via in neighbors:
            if node.type not in RESULT_TYPES:
                continue
            props = dict(node.properties)
            chunk_id = str(props.get("chunk_id") or "")
            if not chunk_id or chunk_id in results or not props.get("text"):
                continue
            if (
                content_types
                and props.get("content_type") not in content_types
                and node.type.lower() not in content_types
            ):
                continue
            if not _in_scope(props, class_level, subject, book_name, chapter_number, pool_language):
                continue
            score = base * 0.7 * HOP_DECAY.get(hop, 0.5)  # neighbours never outrank top seed
            if score < self.relevance_floor:
                continue
            cleaned = _clean_hit(props, score, f"graph:{via.lower()}")
            cleaned["structured_miss"] = structured_miss
            cleaned["graph_hop"] = hop
            results[chunk_id] = cleaned
        ranked = sorted(results.values(), key=lambda r: -r["score"])
        seen, deduped = set(), []
        for r in ranked:
            cit = r["citation"]
            key = (
                cit.get("book"),
                cit.get("chapter_title"),
                cit.get("printed_page"),
                hash((r.get("text") or "")[:400]),
            )
            if key in seen:
                continue
            seen.add(key)
            deduped.append(r)
        return deduped[:top_k]
