"""Graph-only retrieval. The old vector RAG is removed.

Seeding is lexical BM25 over Chunk, Concept, Chapter, Topic, Example,
Exercise and Formula nodes in the graph store, then 1 to 2 hop expansion.
Relevance floor, class/subject/book/chapter scoping and citations are
enforced. answer_key and pdf_page_index never leave this module.
Empty graph returns an empty result, never a vector fallback.
"""

from __future__ import annotations

import logging
import math
import os
import re
from collections import Counter
from dataclasses import dataclass
from typing import Any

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
}


_BN_DIGITS = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")
_SUBJECT_WORDS = {
    "math": ("math", "gonit", "গণিত", "অঙ্ক", "অংক"),
    "science": ("science", "biggan", "বিজ্ঞান"),
    "bangla": ("charupath","চারুপাঠ","anandapath","আনন্দপাঠ","saptoborna","সপ্তবর্ণা","sahitya kanika","সাহিত্য কণিকা","bangla sahitya","bangla", "বাংলা"),
    "english": ("english for today","english", "ইংরেজি"),
    "ict": ("ict", "তথ্য ও যোগাযোগ"),
    "bgs": ("bangladesh and global studies","bangladesh o bishwo porichoy","bishwo porichoy","global studies","bgs", "বাংলাদেশ ও বিশ্বপরিচয়","বিশ্বপরিচয়"),
    "islam": ("islam", "ইসলাম"),
    "higher_math": ("higher math", "ucchotor gonit", "উচ্চতর গণিত"),
    "physics": ("physics", "podarthobiggan", "পদার্থবিজ্ঞান", "podartho", "পদার্থ"),
    "chemistry": ("chemistry", "roshayonbiggan", "রসায়নবিজ্ঞান", "roshayon", "রসায়ন"),
    "biology": ("biology", "jibbiggan", "জীববিজ্ঞান"),
    "bangla_grammar": ("bangla grammar", "বাংলা ব্যাকরণ"),
    "english_grammar": ("english grammar", "ইংরেজি ব্যাকরণ"),
    # SSC commerce / arts / optional subjects (graph v3, class 9-10)
    "accounting": ("accounting", "hisabbiggan", "hisab biggan", "হিসাববিজ্ঞান", "হিসাব বিজ্ঞান"),
    "finance": ("finance and banking", "finance banking", "finance", "banking", "ফিন্যান্স ও ব্যাংকিং", "ফিন্যান্স", "ফিনান্স", "ব্যাংকিং"),
    "business": ("business entrepreneurship", "business uddog", "ব্যবসায় উদ্যোগ", "ব্যবসায় উদ্যোগ", "ব্যবসায় উদ্যোগ বই"),
    "geography": ("geography and environment", "geography", "bhugol", "ভূগোল ও পরিবেশ", "ভূগোল"),
    "economics": ("economics", "orthoniti", "অর্থনীতি"),
    "civics": ("civics and citizenship", "civics", "pouroniti", "পৌরনীতি ও নাগরিকতা", "পৌরনীতি", "নাগরিক শিক্ষা"),
    "history": ("history of bangladesh", "bangladesh history", "history", "itihas", "বাংলাদেশের ইতিহাস ও বিশ্বসভ্যতা", "বাংলাদেশের ইতিহাস", "ইতিহাস"),
    "career": ("career education", "career", "ক্যারিয়ার শিক্ষা", "ক্যারিয়ার"),
    "agriculture": ("agriculture studies", "agriculture", "krishi shikkha", "কৃষিশিক্ষা", "কৃষি শিক্ষা"),
    "home_science": ("home science", "garhasthya biggan", "গার্হস্থ্যবিজ্ঞান", "গার্হস্থ্য বিজ্ঞান", "গার্হস্থ্য"),
    "arts": ("arts and crafts", "charu o karukala", "চারু ও কারুকলা", "চারুকলা"),
    # Topic hints so non-structured queries still hard-filter subject
    "_ict_topic": ("ram", "rom", "computer", "কম্পিউটার", "ইন্টারনেট", "software", "hardware", "binary", "বাইনারি", "hexadecimal", "octal", "number system", "সংখ্যা পদ্ধতি", "logic gate", "লজিক গেট", "machine code", "মেশিন কোড"),
    "_islam_topic": ("islamer stambha", "five pillars", "ইসলামের স্তম্ভ", "নামাজ", "রোজা", "হজ", "যাকাত", "কালেমা", "truthfulness", "sotobadita", "সত্যবাদিতা", "সত্যবাদী", "সততা"),
    "_bgs_topic": ("independence of bangladesh", "bangladesh independence", "independence", "স্বাধীন বাংলাদেশ", "বাংলাদেশের স্বাধীনতা", "স্বাধীনতা", "language movement", "ভাষা আন্দোলন", "বঙ্গবন্ধু", "rivers of bangladesh", "bangladesh rivers", "নদী", "nodi", "পদ্মা", "মেঘনা", "যমুনা","ক্ষুদ্র নৃ-গোষ্ঠী","দুর্যোগ","সামাজিকীকরণ","প্রাকৃতিক সম্পদ","আন্তর্জাতিক সহযোগী","জনসংখ্যা ও উন্নয়ন","টেকসই উন্নয়ন","sdg","ethnic group","disaster management"),
    "_bangla_grammar_topic": ("সমাস", "সন্ধি", "কারক", "ব্যাসবাক্য", "সাধু", "চলিত", "উপসর্গ", "প্রত্যয়","ধ্বনি","বর্ণ","শব্দ","পদ","বাক্য","লিঙ্গ","বচন","পুরুষ","সমার্থক","বিপরীতার্থক","এক কথায় প্রকাশ","বাগধারা","যতিচিহ্ন","samas","sandhi","karak","bakko","shobdo"),
    "_english_grammar_topic": ("tense","present tense","past tense","future tense","voice","narration","direct speech","indirect speech","article","preposition","sentence","verb","noun","pronoun","adjective","adverb","modal","punctuation","synonym","antonym","degree","comparison","parts of speech","subject verb agreement","right form of verb","tag question","suffix","prefix","spelling","capitalization","composition","paragraph writing","letter writing","application writing","essay writing","grammar"),
    "_science_topic": ("measurement", "পরিমাপ ও একক", "একক"),
    "_biology_topic": ("photosynthesis", "সালোকসংশ্লেষণ", "saloksongshleshon", "salokshongshleshon", "meiosis", "মিয়োসিস", "mitosis", "মাইটোসিস", "mitochondria", "মাইটোকন্ড্রিয়া", "cell division", "কোষ বিভাজন"),
    "_accounting_topic": ("debit", "credit", "journal entry", "journal", "ledger", "trial balance", "ডেবিট", "ক্রেডিট", "জাবেদা", "jabeda", "khotian", "reoyamil", "খতিয়ান", "রেওয়ামিল", "হিসাবের বই"),
    "_finance_topic": ("bank account", "central bank", "commercial bank", "cheque", "bank loan", "ব্যাংক হিসাব", "কেন্দ্রীয় ব্যাংক", "বাণিজ্যিক ব্যাংক", "চেক", "আমানত", "bank", "ব্যাংক"),
    "_business_topic": ("entrepreneurship", "entrepreneur", "উদ্যোক্তা", "uddokta", "uddogta", "uddyogta", "শিল্প উদ্যোগ", "ব্যবসায়িক উদ্যোগ"),
    "_geography_topic": ("climate", "weather", "monsoon", "jalbayu", "abohawa", "earthquake", "জলবায়ু", "আবহাওয়া", "মৌসুমি বায়ু", "ভূমিকম্প", "অক্ষাংশ", "দ্রাঘিমা"),
    "_economics_topic": ("demand and supply", "demand", "supply", "chahida", "jogan", "elasticity", "national income", "চাহিদা ও যোগান", "চাহিদা", "যোগান", "স্থিতিস্থাপকতা", "জাতীয় আয়"),
    "_civics_topic": ("constitution", "democracy", "songbidhan", "shongbidhan", "citizen rights", "সংবিধান", "গণতন্ত্র", "নাগরিক অধিকার", "মৌলিক অধিকার"),
    "_history_topic": ("liberation war", "muktijuddho", "1971", "১৯৭১", "মুক্তিযুদ্ধ", "স্বাধীনতা যুদ্ধ", "বিশ্বসভ্যতা"),
    "_career_topic": ("career planning", "পেশা নির্বাচন", "কর্মজীবন"),
    "_agriculture_topic": ("crop production", "ফসল উৎপাদন", "মাটির উর্বরতা", "সেচ ব্যবস্থা","krishi","কৃষি","বীজ","সার","কীটনাশক","মৎস্য","পশুপালন","হাঁস-মুরগি"),
    "_home_science_topic": ("nutrition", "পুষ্টি", "খাদ্য ও পুষ্টি", "গৃহ ব্যবস্থাপনা","garhasthya","খাদ্য","সেলাই","বুনন","শিশু যত্ন","পরিবার"),
    "_arts_topic": ("drawing", "painting", "চিত্রাঙ্কন", "রঙের ব্যবহার"),
}


@dataclass
class StructuredIntent:
    kind: str  # "exercise" | "page"
    chapter: int | None = None
    section: str | None = None  # e.g. "9.1"
    problem_no: int | None = None
    page: int | None = None
    subject: str | None = None
    class_level: int | None = None
    part: int | None = None  # পাঠ / lesson / unit / subsection part number


def _ascii(text: str) -> str:
    return (text or "").lower().translate(_BN_DIGITS)


def detect_subject(query: str) -> str | None:
    """Subject named/hinted in any query (structured or not).

    Longest alias wins so 'bangla grammar'/'higher math' beat the base
    subject, and topic hints (RAM, five pillars, ভাষা আন্দোলন, সমাস)
    map to their book. Returns graph subject value or None.
    """
    q = _ascii(query)
    # Stream/group names are not subjects: "science group physics" is
    # Physics (not general বিজ্ঞান), "humanities group history" is
    # History, "বিজ্ঞান বিভাগের পদার্থবিজ্ঞান" is Physics. Strip the
    # group phrase so its keyword cannot collide with the subject.
    q = re.sub(r"\b(?:science|commerce|arts|humanities|business studies)\s+(?:group|stream|section)\b", " ", q)
    q = re.sub(r"(?:বিজ্ঞান|ব্যবসায়|ব্যবসায়|মানবিক)\s*(?:বিভাগ|শাখা)(?:ের|র)?", " ", q)
    # Explicit subject/book name always beats a topic hint: "BGS
    # liberation war" is BGS, not History; "English grammar tense" is
    # grammar, not English For Today. Short Latin aliases need word
    # boundaries so ram/ict/bgs do not fire inside other words.
    for topic_pass in (False, True):
        best, best_len, best_pri = None, 0, -1
        # Specific SSC subjects beat generic ones on equal-length hits
        # ("SSC science physics": physics, not বিজ্ঞান general science).
        _pri = {"physics": 9, "chemistry": 9, "biology": 9, "higher_math": 9,
                "accounting": 8, "finance": 8, "business": 8, "geography": 8,
                "economics": 8, "civics": 8, "history": 8, "bangla_grammar": 8,
                "english_grammar": 8, "home_science": 8, "science": 1,
                "math": 1, "bangla": 1, "english": 1}
        for key, words in _SUBJECT_WORDS.items():
            if key.startswith("_") != topic_pass:
                continue
            subj = key[1:].removesuffix("_topic") if key.startswith("_") else key
            for w in words:
                hit = bool(re.search(rf"\b{re.escape(w)}\b", q)) if w.isascii() and len(w) <= 4 else w in q
                if hit and (len(w), _pri.get(subj, 5)) > (best_len, best_pri):
                    best, best_len, best_pri = subj, len(w), _pri.get(subj, 5)
        if best:
            return best
    return None


_SSC_ONLY_FALLBACK = {
    "biology": "science", "history": "bgs", "civics": "bgs",
    "economics": "bgs", "geography": "bgs",
    "physics": "science", "chemistry": "science", "higher_math": "math",
}


def resolve_subject_for_class(subject: str | None, class_level: int | None) -> str | None:
    """SSC-only books are stored at class 9; for classes 6-8 map topic
    subjects to the junior book that actually contains them (biology
    photosynthesis -> science, history/civics -> BGS) instead of
    hard-filtering to an empty pool."""
    if subject and class_level in (6, 7, 8) and subject in _SSC_ONLY_FALLBACK:
        return _SSC_ONLY_FALLBACK[subject]
    return subject


# Subjects with no junior (6-8) book in the graph: the SSC book is the
# only copy, so search it at class 9 instead of dropping the subject
# filter (which returned wrong-subject chunks). Junior Agriculture /
# Home Science / Arts books exist in NCTB but are not in graph v3 yet.
_SSC_BOOK_ONLY = {"accounting", "finance", "business", "career",
                  "agriculture", "home_science", "arts"}


def resolve_scope(subject, class_level):
    """(subject, class) actually present in the graph for this query."""
    subj = resolve_subject_for_class(subject, class_level)
    if subj in _SSC_BOOK_ONLY and class_level in (6, 7, 8):
        return subj, 9
    return subj, class_level


def parse_structured_intent(query: str) -> StructuredIntent | None:
    """Parse exercise / page references in Bangla, English and Banglish.

    Examples: "chapter 9.1 er 6 no math", "অনুশীলনী ২.১ এর ২ নং",
    "science boi er 42 no page bujhiye deo", "পৃষ্ঠা ৪২", "page 42".
    A page number is never a problem/math number.
    """
    q = _ascii(query)
    subject = detect_subject(query)
    cls = None
    m = re.search(r"(?:class|শ্রেণি|শ্রেণী|ক্লাস)\s*([6-9]|10)\b", q)
    if m:
        cls = int(m.group(1))
    # Page first: "42 no page", "page 42", "পৃষ্ঠা ৪২", "boi er 42 page"
    m = re.search(
        r"(\d+)\s*(?:no|number|নং|নম্বর)?\.?\s*(?:page|পৃষ্ঠা|prishtha|pristha)\b"
        r"|(?:page|পৃষ্ঠা|prishtha|pristha)\s*(?:no|number|নং|নম্বর)?\.?\s*(\d+)",
        q,
    )
    if m:
        return StructuredIntent("page", page=int(m.group(1) or m.group(2)),
                                subject=subject, class_level=cls)
    part = None
    pm_part = re.search(r"(?:পাঠ|path|lesson|unit|part|অংশ|subsection|section)\s*[-–]?\s*(\d+)", q)
    if pm_part:
        part = int(pm_part.group(1))
    chapter = section = None
    m = re.search(
        r"(?:chapter|ch|chap|অধ্যায়|অধ্যায়|oddhay|অনুশীলনী|onushiloni|exercise|ex)"
        r"\s*(?:er|এর|of)?\s*(\d+)(?:\.(\d+))?",
        q,
    ) or re.search(r"\b(\d+)\.(\d+)\b(?=.*(?:no|নং|নম্বর|math|অঙ্ক|অংক))", q)
    if m:
        chapter = int(m.group(1))
        if m.group(2):
            section = f"{m.group(1)}.{m.group(2)}"
    problem = None
    # Problem number: "6 no", "৬ নং", "question 6" -- but not the chapter
    # number itself and not a decimal section part.
    rest = q
    if m:
        rest = q[: m.start()] + " " + q[m.end():]
    pm = re.search(r"(?:question|q|প্রশ্ন|proshno)\s*(\d+)|(\d+)\s*(?:no|number|নং|নম্বর)\b", rest)
    if pm:
        problem = int(pm.group(1) or pm.group(2))
    if chapter is not None and (problem is not None or section or subject
                                or any(w in q for w in ("exercise", "অনুশীলনী", "onushiloni", "question", "প্রশ্ন"))):
        # Never default an unnamed book/subject to Math: "Charupath ch1 Q2"
        # previously became an exact Math exercise. Subject stays None
        # unless named/hinted; caller scope may supply it.
        return StructuredIntent("exercise", chapter=chapter, section=section,
                                problem_no=problem, subject=subject,
                                class_level=cls, part=part)
    if part is not None and subject:
        return StructuredIntent("exercise", chapter=chapter, section=section,
                                problem_no=problem, subject=subject,
                                class_level=cls, part=part)
    return None


def _bn(num: int) -> str:
    return str(num).translate(str.maketrans("0123456789", "০১২৩৪৫৬৭৮৯"))


def _problem_pattern(no: int) -> re.Pattern:
    # Problem heading at line start / after space: "৬।", "6।", "৬ |", "6."
    return re.compile(rf"(?:^|[\n\s])\s*(?:প্রশ্ন\s*)?(?:{_bn(no)}|{no})\s*[।|\.:)]\s")


def _actual_page_in_text(text: str, page: int) -> bool:
    """True if the chunk text carries the printed book page header.

    Graph printed_page is a PDF offset (often +4/+5 vs the book), so the
    header inside OCR text ("৪২" near বিজ্ঞান/গণিত, or standalone line)
    is the page the student means.
    """
    bn = _bn(page)
    return bool(
        re.search(rf"(?:^|\n)\s*(?:{bn}|{page})\s*(?:বিজ্ঞান|গণিত|science|math)", text)
        or re.search(rf"(?:বিজ্ঞান|গণিত)\s*(?:{bn}|{page})(?:\s|$|\n)", text)
    )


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
    r"|(?:অনুশীলনী\s*[০-৯0-9]+(?:\.[০-৯0-9]+)?[^\n]{0,60})"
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


def _tokens(text: str) -> list[str]:
    return [t for t in _TOKEN_RE.findall((text or "").lower()) if t not in _STOP]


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
) -> bool:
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
        node_chapter = _as_int(props.get("chapter_number"))
        if node_chapter is not None and node_chapter != chapter_number:
            return False
    return True


def _clean_hit(props: dict[str, Any], score: float, source: str) -> dict[str, Any]:
    chunk_id = str(props.get("chunk_id") or "")
    return {
        "chunk_id": chunk_id,
        "text": props.get("text", ""),
        "score": round(float(score), 4),
        "source": source,
        "citation": {
            "book": props.get("book_name") or props.get("book_title") or "",
            "chapter_number": _as_int(props.get("chapter_number")),
            "chapter_title": props.get("chapter_title", ""),
            "printed_page": _as_int(props.get("printed_page")),
            "chunk_id": chunk_id,
        },
        "book_id": str(props.get("book_id") or ""),
        "chapter_id": str(props.get("chapter_id") or ""),
        "class_level": _as_int(props.get("class_level")),
        "subject": props.get("subject", ""),
        "topic": props.get("topic", ""),
        "content_type": props.get("content_type", ""),
    }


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
        self._index: list[tuple[Node, Counter[str], int]] | None = None
        self._df: Counter = Counter()
        self._avg_len = 1.0

    def _build_index(self) -> None:
        docs: list[tuple[Node, Counter[str], int]] = []
        df: Counter[str] = Counter()
        total = 0
        for node in self.store.all_nodes():
            if node.type not in SEED_TYPES:
                continue
            props = node.properties
            headings = extract_headings(str(props.get("text", "")))
            # Index every addressable coordinate a student may ask by:
            # book, subject, chapter number+title, printed page, section/
            # subsection headings (repeated = field boost), exercise and
            # question numbers present in the chunk.
            qnos = " ".join(
                f"question {m} প্রশ্ন {m}"
                for m in re.findall(r"(?:^|[\n\s])([০-৯0-9]{1,2})\s*[।\.:)]\s", str(props.get("text", "")))[:12]
            )
            text = " ".join(
                str(x)
                for x in (
                    node.name,
                    props.get("book_name", ""),
                    props.get("subject", ""),
                    props.get("topic", ""),
                    props.get("chapter_title", ""),
                    props.get("chapter_title", ""),
                    f"chapter {props.get('chapter_number','')} অধ্যায় {props.get('chapter_number','')}",
                    f"page {props.get('printed_page','')} পৃষ্ঠা {props.get('printed_page','')}",
                    " ".join(headings * 3),
                    qnos,
                    props.get("text", ""),
                    props.get("formula", ""),
                )
            )
            counts = Counter(_tokens(text))
            if not counts:
                continue
            docs.append((node, counts, sum(counts.values())))
            total += sum(counts.values())
            df.update(counts.keys())
        self._index, self._df = docs, df
        self._avg_len = (total / len(docs)) if docs else 1.0

    def _seed_scores(
        self,
        query: str,
        class_level: int | None,
        subject: str | None,
        book_name: str | None,
        chapter_number: int | None,
    ) -> list[tuple[Node, float]]:
        if self._index is None:
            self._build_index()
        from rag.query_normalizer import normalize_query

        q_tokens = _tokens(normalize_query(query))
        if not q_tokens or not self._index:
            return []
        n_docs = len(self._index)
        scored = []
        for node, counts, length in self._index:
            if not _in_scope(node.properties, class_level, subject, book_name, chapter_number):
                continue
            score = 0.0
            for token in q_tokens:
                tf = counts.get(token, 0)
                df = self._df.get(token, 0)
                if not tf and len(token) >= 4:
                    # Bangla suffix stemming: পিথাগোরাস matches পিথাগোরাসের
                    for doc_token, doc_tf in counts.items():
                        if doc_token.startswith(token) or token.startswith(doc_token):
                            tf += doc_tf
                            df = max(df, self._df.get(doc_token, 0))
                if not tf:
                    continue
                idf = math.log(1 + (n_docs - df + 0.5) / (df + 0.5))
                score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * length / self._avg_len))
            # Chapter-name / subsection fuzzy match: title+heading tokens
            # overlapping the query (prefix-tolerant for Bangla suffixes
            # and OCR drift) outweigh body BM25, which generic page-
            # bucket titles and long chunks otherwise dilute.
            title_text = " ".join([str(node.properties.get("chapter_title", "")),
                                   str(node.properties.get("topic", "")),
                                   " ".join(extract_headings(str(node.properties.get("text", ""))))])
            title_tokens = set(_tokens(title_text))
            qset = [t for t in q_tokens if len(t) >= 3 and not t.isdigit()]
            # Exact chapter-name phrase in title/topic/heading/body
            # heading line: ordinal-only chapter_title metadata (e.g.
            # পঞ্চম অধ্যায়) hides real titles like সালোকসংশ্লেষণ /
            # ভৌত রাশি এবং তাদের পরিমাপ inside chunk text.
            body_low = str(node.properties.get("text", "")).lower()
            bigrams = [" ".join(qset[k:k + 2]) for k in range(len(qset) - 1)]
            if any(len(b) >= 6 and (b in title_text.lower() or b in body_low) for b in bigrams):
                score += 4.0  # exact chapter-name phrase
            elif any(len(t) >= 6 and t in title_text.lower() for t in qset):
                score += 2.0  # exact long title token (সালোকসংশ্লেষণ)
            if qset and title_tokens:
                hits = sum(1 for t in qset if any(
                    tt == t or tt.startswith(t) or t.startswith(tt) for tt in title_tokens))
                if hits:
                    score += 2.5 * hits / len(qset)
                    if hits == len(qset):
                        score += 1.5  # full chapter-name match
            if score > 0:
                scored.append((node, score / (score + 0.5)))
        scored.sort(key=lambda item: -item[1])
        return scored


    def _structured_search(self, intent, class_level, subject, top_k):
        """Deterministic exercise/page lookup over Chunk nodes.

        Chapter metadata in the graph is shifted at chapter boundaries
        (e.g. Class-8 Math ch.9 Pythagoras chunks are labelled chapter 8,
        its exercise chapter 9), so chapter is a boost, not a hard filter.
        Class + subject are hard filters; text signals (exercise label,
        section, problem heading, printed page header) decide ranking.
        Neighbouring chunks (same book, adjacent printed_page) are added
        so a problem split across chunks is complete.
        """
        if self._index is None:
            self._build_index()
        cls = intent.class_level or class_level
        if cls == 10: cls = 9  # NCTB 9-10 books stored as class 9
        subj, cls = resolve_scope(intent.subject or subject, cls)
        chunks = []
        for node, _counts, _len in self._index:
            if node.type != "Chunk" or not node.properties.get("text"):
                continue
            props = node.properties
            if cls is not None and _as_int(props.get("class_level")) != cls:
                continue
            if subj and str(props.get("subject") or "").lower() != subj.lower():
                continue
            chunks.append(node)
        if not chunks:
            return []
        seen_text = set(); deduped = []
        for node in chunks:
            key = hash(str(node.properties.get("text", ""))[:400])
            if key in seen_text: continue
            seen_text.add(key); deduped.append(node)
        chunks = deduped
        # Anchor: page of the exercise/section heading; problems follow it.
        anchor = None
        if intent.kind == "exercise" and intent.chapter:
            a = intent.chapter; b = int(intent.section.split(".")[1]) if intent.section else 1
            pats = [rf"অনুশীলনী\s*(?:{_bn(a)}|{a})\s*\.\s*(?:{_bn(b)}|{b})",
                    rf"(?:^|[\n\s])(?:{_bn(a)}|{a})\s*\.\s*(?:{_bn(b)}|{b})\s"]
            pages = [_as_int(n.properties.get("printed_page")) for n in chunks
                     if any(re.search(pat, str(n.properties.get("text",""))) for pat in pats)
                     and abs((_as_int(n.properties.get("chapter_number")) or a) - a) <= 1]
            pages = [x for x in pages if x is not None]
            if pages and intent.problem_no:
                def _density(pg):
                    return sum(1 for n in chunks if pg <= (_as_int(n.properties.get("printed_page")) or -99) <= pg + 10
                               and _problem_pattern(intent.problem_no).search(str(n.properties.get("text", ""))))
                anchor = max(sorted(set(pages)), key=_density)
            elif pages:
                anchor = min(pages)
        scored = []
        for node in chunks:
            props, text = node.properties, str(props.get("text", ""))
            score = 0.0
            if intent.kind == "page" and intent.page:
                page = _as_int(props.get("printed_page"))
                if _actual_page_in_text(text, intent.page):
                    score += 100
                if page == intent.page:
                    score += 60
                elif page is not None and abs(page - intent.page) == 1:
                    score += 25
                elif page is not None and abs(page - intent.page) == 2:
                    score += 10
            else:
                meta_ch = _as_int(props.get("chapter_number"))
                if intent.chapter is not None:
                    if meta_ch == intent.chapter:
                        score += 30
                    elif meta_ch is not None and abs(meta_ch - intent.chapter) == 1:
                        score += 12  # boundary shift in graph metadata
                    elif meta_ch is not None and subj not in ("english", "english_grammar"):
                        score -= 70  # far chapter: answer-key / other chapter
                if intent.section:
                    a, b = intent.section.split(".")
                    if re.search(rf"অনুশীলনী\s*(?:{_bn(int(a))}|{a})\s*\.\s*(?:{_bn(int(b))}|{b})", text):
                        score += 80
                    elif re.search(rf"(?:^|[\n\s])(?:{_bn(int(a))}|{a})\s*\.\s*(?:{_bn(int(b))}|{b})\s", text):
                        score += 45
                elif intent.chapter is not None and re.search(
                    rf"অনুশীলনী\s*(?:{_bn(intent.chapter)}|{intent.chapter})(?:\s|\.|\n)", text):
                    score += 60
                # Non-math books label questions নমুনা/সৃজনশীল/কর্ম-অনুশীলন,
                # and X.Y is often a section heading, not অনুশীলনী X.Y.
                if any(h in text for h in ("নমুনা প্রশ্ন", "সৃজনশীল প্রশ্ন", "কর্ম-অনুশীলন", "কর্ম অনুশীলন", "অনুশীলনী", "অনুশীলন")):
                    score += 35
                # English For Today / Grammar: Activity/Exercise/Task
                # headings, lettered questions (A./B.), Unit/Lesson in
                # chapter_title (chapter_number is a sequence id there,
                # not the unit number -- do not trust it for English).
                if subj in ("english", "english_grammar"):
                    if re.search(r"(?i)\b(activity|exercise|task|pair work|group work)\b", text):
                        score += 45
                    if intent.part and re.search(
                            rf"(?i)\b(?:unit|lesson)\s*(?:{intent.part}|{_bn(intent.part)})\b",
                            text + " " + str(props.get("chapter_title", ""))):
                        score += 80
                    if intent.problem_no and re.search(
                            rf"(?im)^\s*(?:{intent.problem_no}[.)]|{chr(64+intent.problem_no) if intent.problem_no<=26 else ''}[.)])\s", text):
                        score += 50
                if intent.section and re.search(rf"(?:^|[\n\s]){re.escape(intent.section)}\s+\S", text):
                    score += 45  # section X.Y heading present (physics/economics)
                if getattr(intent, "part", None):
                    if re.search(rf"(?:পাঠ|path|lesson|unit|part|অংশ)\s*[-–]?\s*(?:{_bn(intent.part)}|{intent.part})\b", text, re.I):
                        score += 70
                # Chapter-name query tokens in title/headings
                _title = str(props.get("chapter_title", ""))
                if _title and len(_title) > 3 and _title in text:
                    score += 5
                if intent.problem_no:
                    _pm = _problem_pattern(intent.problem_no).search(text)
                    if _pm and "অনুশীলনী" in text[max(0, _pm.start() - 600):_pm.start()]:
                        score += 40
                    if _pm:
                        score += 70
                        # Sequence context: neighbours in problem list
                        if _problem_pattern(intent.problem_no - 1).search(text):
                            score += 8
                        if _problem_pattern(intent.problem_no + 1).search(text):
                            score += 8
                        _prev = _problem_pattern(intent.problem_no - 1).search(text) if intent.problem_no > 1 else None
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
                        score += (max(0, 60 - 8 * (pg - anchor)) if anchor <= pg <= anchor + 10 else -70)
                if "উত্তরমালা" in text or "উত্তরমালা" in str(props.get("chapter_title","")):
                    score -= 80
                if props.get("content_type") == "exercise_question":
                    score += 10
                for lab in re.finditer(r"অনুশীলনী\s*([০-৯0-9]+)\s*\.\s*([০-৯0-9]+)", text):
                    la = int(lab.group(1).translate(_BN_DIGITS)); lb = int(lab.group(2).translate(_BN_DIGITS))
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
            if intent.kind == "exercise" and intent.problem_no and not _problem_pattern(
                    intent.problem_no).search(str(node.properties.get("text", ""))):
                continue
            chosen[node.id] = (node, score)
        if not chosen and scored:
            # Never substitute a different exercise/question: if the
            # requested problem number is absent, fall through to
            # lexical search (honest not-found) instead of presenting
            # another question as the requested one.
            if intent.kind == "exercise" and intent.problem_no:
                return []
            chosen[scored[0][0].id] = scored[0]
        by_book_page = {}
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
        out = []
        for node, score in ranked:
            # Never overwrite citation metadata with the requested
            # chapter/page: that fabricated exact chips contradicting
            # the answer ("page not found" beside a page chip).
            exact = False
            if intent.kind == "page" and intent.page:
                exact = _actual_page_in_text(str(node.properties.get("text", "")), intent.page) or _as_int(node.properties.get("printed_page")) == intent.page
            elif intent.kind == "exercise":
                exact = bool(intent.problem_no and _problem_pattern(intent.problem_no).search(str(node.properties.get("text", "")))
                             and (not intent.chapter or abs((_as_int(node.properties.get("chapter_number")) or intent.chapter) - intent.chapter) <= 1))
            conf = min(0.99, 0.55 + score / 300) if exact else min(0.62, 0.40 + score / 400)
            hit = _clean_hit(dict(node.properties), conf, f"graph:{intent.kind}")
            hit["exact_match"] = exact
            hit["match_score"] = score
            out.append(hit)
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
        **_ignored: Any,
    ) -> list[dict[str, Any]]:
        if not self.enabled or self.store.is_empty():
            return []
        # Query-named/hinted subject wins over a stale caller subject
        # (audit: commerce/arts queries returned English/Bangla/Math).
        subject, class_level = resolve_scope(detect_subject(query) or subject, class_level)
        intent = parse_structured_intent(query)
        if intent is not None:
            hits = self._structured_search(intent, class_level, subject, top_k)
            if hits:
                return hits
        seeds = self._seed_scores(query, class_level, subject, book_name, chapter_number)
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
            if not _in_scope(props, class_level, subject, book_name, chapter_number):
                continue
            score = base * HOP_DECAY.get(hop, 0.5)
            if score < self.relevance_floor:
                continue
            cleaned = _clean_hit(props, score, f"graph:{via.lower()}")
            cleaned["graph_hop"] = hop
            results[chunk_id] = cleaned
        ranked = sorted(results.values(), key=lambda r: -r["score"])
        seen, deduped = set(), []
        for r in ranked:
            cit = r["citation"]
            key = (cit.get("book"), cit.get("chapter_title"), cit.get("printed_page"),
                   hash((r.get("text") or "")[:400]))
            if key in seen:
                continue
            seen.add(key)
            deduped.append(r)
        return deduped[:top_k]
