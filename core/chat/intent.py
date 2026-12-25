"""Message understanding, entity extraction, and scope resolution for ThinkBuddy AI Tutor.

Extracts structured query context from student messages:
- class_level (6-10, 'SSC' -> 9/10)
- subject (math, science, english, bangla)
- chapter (number or keyword)
- exercise_label ('অনুশীলনী ১', '9.1', 'ex 1.1')
- question_no (int, e.g. 3, 5)
- subpart ('ক', 'খ', 'a', 'b')

Scope Hierarchy: Explicit in current message > Earlier conversation turns > Student profile default.
"""

from __future__ import annotations

import logging
import re
from dataclasses import dataclass
from typing import Any

# Bengali to ASCII digits translation
BANGLA_DIGIT_MAP = str.maketrans("০১২৩৪৫৬৭৮৯", "0123456789")


def normalize_digits(text: str) -> str:
    """Translate Bengali digits to standard ASCII digits."""
    return text.translate(BANGLA_DIGIT_MAP)


@dataclass
class ExtractedIntent:
    """Structured understanding of student message."""

    raw_query: str
    class_level: int | None = None
    subject: str | None = None
    chapter: str | None = None
    exercise_label: str | None = None
    question_no: int | None = None
    subpart: str | None = None
    subsection: str | None = None  # "2.3" section or "পাঠ-3" part
    is_retry: bool = False
    is_asking_library: bool = False


# Known NCTB chapter names across curriculum
CHAPTER_NAME_MAP: dict[str, tuple[str, str]] = {
    "প্যাটার্ন": ("math", "1"),
    "pattern": ("math", "1"),
    "মুনাফা": ("math", "2"),
    "profit": ("math", "2"),
    "perimap": ("math", "3"),
    "পরিমাপ": ("math", "3"),
    "measurement": ("math", "3"),
    "বীজগণিতীয় সূত্রাবলী": ("math", "4"),
    "বীজগণিতীয় ভগ্নাংশ": ("math", "5"),
    "সরল সহসমীকরণ": ("math", "6"),
    "সেট": ("math", "7"),
    "set": ("math", "7"),
    "চতুর্ভুজ": ("math", "8"),
    "quadrilateral": ("math", "8"),
    "পিথাগোরাস": ("math", "9"),
    "pythagoras": ("math", "9"),
    "বৃত্ত": ("math", "10"),
    "circle": ("math", "10"),
    "তথ্য ও উপাত্ত": ("math", "11"),
    "পরিসংখ্যান": ("math", "11"),
    "statistics": ("math", "11"),
    "stat": ("math", "11"),
    "ত্রিকোণমিতি": ("math", "9"),
    "trigonometry": ("math", "9"),
    "সালোকসংশ্লেষণ": ("biology", "14"),
    "photosynthesis": ("biology", "14"),
    "বাস্তুতন্ত্র": ("science", "14"),
    "ecosystem": ("science", "14"),
    "ব্যাপন": ("science", "3"),
    "অভিস্রবণ": ("science", "3"),
    "পরমাণু": ("science", "6"),
    "মহাকর্ষ": ("science", "7"),
    "gravity": ("science", "7"),
}


def parse_student_intent(text: str) -> ExtractedIntent:
    """Parse text and extract educational entities."""
    clean = normalize_digits(text).strip()
    clean_lower = clean.lower()

    intent = ExtractedIntent(raw_query=text)

    # 1. Retry detection
    retry_triggers = ["try again", "আবার চেষ্টা করো", "আবার চেষ্টা কর", "retry", "আবার বলো", "আবার বলো তো"]
    if clean_lower in retry_triggers or any(clean_lower.startswith(t) for t in retry_triggers):
        intent.is_retry = True
        return intent

    # 2. Asking library books
    library_triggers = [
        "what books",
        "which books",
        "kon boi",
        "kon kon boi",
        "books available",
        "library",
        "বই আছে",
        "কোন বই",
        "কী কী বই",
        "কি কি বই",
        "ssc books",
        "ssc boi",
        "বইগুলো কী",
        "বইগুলো কি",
    ]
    if any(t in clean_lower for t in library_triggers):
        intent.is_asking_library = True

    # 3. Class detection
    # Check explicit SSC / HSC
    if re.search(r"\b(admission|medical admission|gst|buet|du admission|ভর্তি)\b", clean_lower):
        intent.class_level = 13  # Admission
    elif re.search(r"\b(hsc|এইচএসসি|class\s*11|একাদশ)\b", clean_lower):
        intent.class_level = 11
    elif re.search(r"\b(class\s*12|দ্বাদশ)\b", clean_lower):
        intent.class_level = 12
    elif re.search(r"\b(ssc|এসএসসি|class\s*(?:9|10)|৯ম|১০ম|নবম|দশম)\b", clean_lower):
        intent.class_level = 9  # SSC maps to Class 9-10
    else:
        m_cls = re.search(r"\b(?:class|শ্রেণি|ক্লাস)\s*(1[0-3]|[6-9])\b", clean_lower)
        if m_cls:
            intent.class_level = int(m_cls.group(1))
        elif re.search(r"\b(?:৬ষ্ঠ|ষষ্ঠ)\b", clean_lower):
            intent.class_level = 6
        elif re.search(r"\b(?:৭ম|সপ্তম)\b", clean_lower):
            intent.class_level = 7
        elif re.search(r"\b(?:৮ম|অষ্টম)\b", clean_lower):
            intent.class_level = 8
        elif re.search(r"\b(?:৯ম|নবম)\b", clean_lower):
            intent.class_level = 9
        elif re.search(r"\b(?:১০ম|দশম)\b", clean_lower):
            intent.class_level = 10

    # 4. Subject detection (all graph subjects; longest/most specific first)
    _subjects = [
        (
            "higher_math",
            [
                "higher mathematics",
                "higher math",
                "higher-math",
                "উচ্চতর গণিত",
                "উচ্চতরগণিত",
                "হায়ার ম্যাথ",
                "হায়ার ম্যাথ",
                "ucchotoro gonit",
                "ucchotor gonit",
                "uchchotoro gonit",
                "uchchotor gonit",
                "ucchotor",
            ],
        ),
        (
            "bangla_grammar",
            [
                "bangla grammar",
                "বাংলা ব্যাকরণ",
                "সমাস",
                "সন্ধি",
                "কারক",
                "ব্যাসবাক্য",
                "সাধু",
                "চলিত",
                "ধ্বনি",
                "বর্ণ",
                "উপসর্গ",
                "প্রত্যয়",
                "বাগধারা",
                "এক কথায় প্রকাশ",
                "সমার্থক",
                "বিপরীতার্থক",
            ],
        ),
        (
            "english_grammar",
            [
                "english grammar and composition",
                "english grammar",
                "grammar and composition",
                "ইংরেজি ব্যাকরণ",
                "tense",
                "parts of speech",
                "voice",
                "narration",
                "preposition",
                "article",
                "modal",
                "punctuation",
                "synonym",
                "antonym",
                "adverb",
                "adjective",
                "pronoun",
                "right form of verb",
                "tag question",
                "grammar",
            ],
        ),
        ("physics", ["physics", "পদার্থবিজ্ঞান", "podarthobiggan", "পদার্থ", "podartho"]),
        ("chemistry", ["chemistry", "রসায়নবিজ্ঞান", "রসায়ন", "roshayon"]),
        (
            "biology",
            [
                "biology",
                "জীববিজ্ঞান",
                "jibbiggan",
                "photosynthesis",
                "saloksongshleshon",
                "সালোকসংশ্লেষণ",
                "mitochondria",
                "মাইটোকন্ড্রিয়া",
                "meiosis",
                "মিয়োসিস",
            ],
        ),
        (
            "accounting",
            [
                "accounting",
                "হিসাববিজ্ঞান",
                "hisabbiggan",
                "debit",
                "credit",
                "journal",
                "ledger",
                "trial balance",
                "ডেবিট",
                "ক্রেডিট",
                "জাবেদা",
                "jabeda",
                "খতিয়ান",
                "রেওয়ামিল",
            ],
        ),
        (
            "finance",
            [
                "finance and banking",
                "finance",
                "banking",
                "ফিন্যান্স",
                "ব্যাংকিং",
                "bank account",
                "central bank",
                "cheque",
                "ব্যাংক হিসাব",
                "কেন্দ্রীয় ব্যাংক",
                "চেক",
                "bank",
                "ব্যাংক",
            ],
        ),
        (
            "business",
            [
                "business entrepreneurship",
                "ব্যবসায় উদ্যোগ",
                "entrepreneurship",
                "entrepreneur",
                "উদ্যোক্তা",
                "uddokta",
                "uddogta",
            ],
        ),
        (
            "geography",
            [
                "geography",
                "ভূগোল",
                "bhugol",
                "climate",
                "weather",
                "jalbayu",
                "জলবায়ু",
                "আবহাওয়া",
                "ভূমিকম্প",
            ],
        ),
        (
            "economics",
            [
                "economics",
                "অর্থনীতি",
                "orthoniti",
                "demand",
                "supply",
                "chahida",
                "jogan",
                "চাহিদা",
                "যোগান",
            ],
        ),
        (
            "civics",
            [
                "civics",
                "পৌরনীতি",
                "pouroniti",
                "constitution",
                "songbidhan",
                "সংবিধান",
                "নাগরিক অধিকার",
                "গণতন্ত্র",
            ],
        ),
        (
            "bgs",
            [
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
                "independence of bangladesh",
                "bangladesh independence",
                "independence",
                "স্বাধীন বাংলাদেশ",
                "বাংলাদেশের স্বাধীনতা",
                "স্বাধীনতা",
                "language movement",
                "ভাষা আন্দোলন",
                "rivers of bangladesh",
                "নদী",
                "nodi",
                "ক্ষুদ্র নৃ-গোষ্ঠী",
                "দুর্যোগ",
            ],
        ),
        (
            "history",
            [
                "history",
                "ইতিহাস",
                "itihas",
                "liberation war",
                "muktijuddho",
                "মুক্তিযুদ্ধ",
                "1971",
                "১৯৭১",
                "বিশ্বসভ্যতা",
            ],
        ),
        (
            "career",
            [
                "career education",
                "career",
                "kormo o jibonmukhi",
                "কর্ম ও জীবনমুখী শিক্ষা",
                "কর্ম ও জীবনমুখী",
                "জীবনমুখী শিক্ষা",
                "ক্যারিয়ার শিক্ষা",
                "ক্যারিয়ার",
            ],
        ),
        (
            "physical_education",
            [
                "physical education",
                "sharirik shikkha",
                "sharirik shiksha",
                "শারীরিক শিক্ষা ও স্বাস্থ্য",
                "শারীরিক শিক্ষা",
                "স্বাস্থ্য শিক্ষা",
            ],
        ),
        ("agriculture", ["agriculture", "কৃষি শিক্ষা", "krishi", "ফসল উৎপাদন"]),
        ("home_science", ["home science", "গার্হস্থ্য বিজ্ঞান", "গার্হস্থ্য", "খাদ্য ও পুষ্টি"]),
        ("arts", ["arts and crafts", "চারু ও কারুকলা", "চারুকলা", "চিত্রাঙ্কন"]),
        (
            "ict",
            [
                "ict",
                "তথ্য ও যোগাযোগ",
                "computer",
                "কম্পিউটার",
                " ram",
                " rom",
                "internet",
                "ইন্টারনেট",
                "binary",
                "বাইনারি",
                "logic gate",
                "লজিক গেট",
            ],
        ),
        (
            "islam",
            [
                "islam",
                "ইসলাম",
                "five pillars",
                "ইসলামের স্তম্ভ",
                "নামাজ",
                "রোজা",
                "truthfulness",
                "সত্যবাদিতা",
                "সত্যবাদী",
            ],
        ),
        (
            "math",
            [
                "math",
                "maths",
                "গণিত",
                "gonit",
                "onko",
                "অঙ্ক",
                "algebra",
                "geometry",
                "trigonometry",
                "ত্রিকোণমিতি",
                "পরিসংখ্যান",
                "statistics",
            ],
        ),
        (
            "science",
            [
                "general science",
                "science",
                "সাধারণ বিজ্ঞান",
                "বিজ্ঞান",
                "biggan",
                "measurement and unit",
                "পরিমাপ ও একক",
            ],
        ),
        ("english", ["english for today", "eft", "english", "ইংরেজি"]),
        (
            "bangla",
            [
                "charupath",
                "চারুপাঠ",
                "anandapath",
                "আনন্দপাঠ",
                "saptoborna",
                "সপ্তবর্ণা",
                "sahitya kanika",
                "সাহিত্য কণিকা",
                "bangla",
                "বাংলা",
            ],
        ),
    ]
    # Answer-language request is not the subject: "in bangla" /
    # "banglay bolo" / "in english" after a math answer must not
    # re-scope retrieval to Bangla/English (it answered বাংলা
    # নববর্ষ for a trig follow-up). Subject prefix from the UI
    # ("[বিষয় / Subject: ...]") is separate and still counts.
    clean_lower = re.sub(
        r"\bin\s+(?:bangla|english|banglish)\b"
        r"|\b(?:banglay|bangla\s+te|english\s+e|banglish\s+e)\s*(?:bolo|dao|explain|likho)?\b"
        r"|বাংলায়\s*(?:বলো|বলুন|দাও)?|বাংলাতে\s*(?:বলো|দাও)?|ইংরেজিতে\s*(?:বলো|দাও)?",
        " ",
        clean_lower,
    )
    # Stream/group keyword is not the subject ("science group
    # physics" -> physics, not general science).
    clean_lower = re.sub(
        r"\b(?:science|commerce|arts|humanities|business studies)\s+(?:group|stream|section)\b",
        " ",
        clean_lower,
    )
    clean_lower = re.sub(r"(?:বিজ্ঞান|ব্যবসায়|ব্যবসায়|মানবিক)\s*(?:বিভাগ|শাখা)(?:ের|র)?", " ", clean_lower)
    if ("history" in clean_lower or "ইতিহাস" in clean_lower) and not any(
        w in clean_lower for w in ("bgs", "বিশ্বপরিচয়", "global studies")
    ):
        intent.subject = "history"
    for _subj, _words in _subjects:
        if intent.subject:
            break
        # Latin aliases need word boundaries ("bank" in "bankrupt",
        # "arts" in "parts of speech", "set"/"stat" chapter names).
        if any(
            (
                bool(re.search(rf"\b{re.escape(w)}\b", clean_lower))
                if w.isascii()
                else w in clean_lower
            )
            for w in _words
        ):
            intent.subject = _subj
            break

    # 5. Chapter detection
    m_ch = re.search(r"\b(?:chapter|অধ্যায়|অধ্যায়|ch|chap)\s*([0-9]+)\b", clean_lower)
    if m_ch:
        intent.chapter = m_ch.group(1)

    for ch_name, (subj, _ch_num) in CHAPTER_NAME_MAP.items():
        if (
            bool(re.search(rf"\b{re.escape(ch_name)}\b", clean_lower))
            if ch_name.isascii()
            else ch_name in clean_lower
        ):
            if not intent.subject:
                intent.subject = subj
            # Do NOT pin chapter number from the name map: it is
            # class-specific (photosynthesis = SSC Biology ch.14 but
            # Class-6 Science ch.5) and a wrong pin hard-filters the
            # correct book to an empty pool. Title/phrase retrieval
            # locates the chapter instead.
            break

    # 6. Exercise label detection (e.g. 9.1, 1.1, অনুশীলনী ১, ex 1.2)
    m_ex = re.search(r"\b(?:অনুশীলনী|onushiloni|exercise|ex)\s*([0-9]+(?:\.[0-9]+)?)\b", clean_lower)
    if m_ex:
        intent.exercise_label = f"অনুশীলনী {m_ex.group(1)}"
        if "." in m_ex.group(1):
            intent.chapter = m_ex.group(1).split(".")[0]
    else:
        # Standalone decimal like "9.1 er 5 no" -- but not a measurement
        # ("3.5 cm", "pi 3.14"), which previously became exercise 3.5.
        m_dec = re.search(
            r"\b([0-9]+\.[0-9]+)\b(?=.*(?:\bno\b|নং|নম্বর|question|প্রশ্ন|exercise|অনুশীলনী|onushiloni|math|অঙ্ক))",
            clean_lower,
        )
        if m_dec:
            intent.exercise_label = f"অনুশীলনী {m_dec.group(1)}"
            intent.chapter = m_dec.group(1).split(".")[0]
        elif intent.chapter and (
            "onushiloni" in clean_lower or "অনুশীলনী" in clean_lower or "exercise" in clean_lower
        ):
            intent.exercise_label = f"অনুশীলনী {intent.chapter}"
        elif "onushiloni" in clean_lower or "অনুশীলনী" in clean_lower or "exercise" in clean_lower:
            intent.exercise_label = "অনুশীলনী"

    # 6b. Subsection / bold-heading coordinate ("subsection 2.3",
    # "chapter 2 path 3", "পাঠ ৩"): v6 subsection_id address.
    m_subsec = re.search(
        r"(?:subsection|sub-section|sub section|section|অংশ|উপঅধ্যায়|উপ-অধ্যায়)"
        r"\s*[-–]?\s*([0-9]+\.[0-9]+)"
        r"|([0-9]+\.[0-9]+)\s*(?:subsection|sub-section|section|অংশ)",
        clean_lower,
    )
    if m_subsec:
        intent.subsection = m_subsec.group(1) or m_subsec.group(2)
        if not intent.chapter:
            intent.chapter = intent.subsection.split(".")[0]
    else:
        m_path = re.search(
            r"(?:পাঠ|path|part|অংশ|subsection|sub-section)"
            r"\s*[-–]?\s*([0-9]+)(?!\s*\.\s*[0-9])",
            clean_lower,
        )
        if m_path:
            intent.subsection = f"পাঠ-{m_path.group(1)}"

    # 7. Question number detection (e.g. "3 no", "৩ নং", "no 5", "question 3", "৫ নম্বর")
    # First match "no 3", "question 3", "নং ৩", "নম্বর ৩"
    # Strip page/chapter references first: "page 42 no" / "chapter 9 no"
    # are not question 42/9.
    q_rest = re.sub(
        r"(?:page|পৃষ্ঠা|pristha|chapter|অধ্যায়|অধ্যায়|unit|lesson)\s*(?:no|নং)?\.?\s*[0-9]+(?:\.[0-9]+)?",
        " ",
        clean_lower,
    )
    m_q = re.search(
        r"(?:question|প্রশ্ন|proshno)\s*(?:no|নং|নম্বর|নাম্বার|number)?\s*[:.]?\s*([0-9]+)|(?:^|\s)no\.?\s*([0-9]+)\b",
        q_rest,
    )
    if m_q:
        intent.question_no = int(m_q.group(1) or m_q.group(2))
    else:
        m_q2 = re.search(r"(?<!\.)\b([0-9]+)\s*(?:no|নং|নম্বর|নাম্বার|number)", q_rest)
        if m_q2:
            intent.question_no = int(m_q2.group(1))

    # 8. Subpart detection (e.g. "ক", "খ", "গ", "ঘ", "part a", "a")
    m_sub = re.search(
        r"(?:question|প্রশ্ন|part|পার্ট)\s*([কখগঘabcd])\b|\b([কখগঘ])\s*(?:নং|পার্ট|part)\b", clean_lower
    )
    if m_sub and intent.question_no is not None:
        raw_sub = m_sub.group(1) or m_sub.group(2)
        # normalize a->ক, b->খ, c->গ, d->ঘ
        trans_sub = {"a": "ক", "b": "খ", "c": "গ", "d": "ঘ"}
        intent.subpart = trans_sub.get(raw_sub, raw_sub)

    return intent


def resolve_effective_scope(
    current_intent: ExtractedIntent,
    history_messages: list[dict[str, Any]] | None = None,
    student_profile: dict[str, Any] | None = None,
    class_override: int | None = None,
) -> dict[str, Any]:
    """Resolve effective academic scope using strict priority:

    1. Explicitly present in current message
    2. Derived from recent conversation turns
    3. Student profile defaults
    """
    profile = student_profile or {"class_level": 8, "medium": "bn"}

    # 1. Start with profile default
    effective_class = int(profile.get("class_level", 8))
    effective_subject = None  # never default unnamed subject to Math
    effective_chapter = None
    effective_exercise = None
    effective_qno = None
    effective_subpart = None
    effective_subsection = None

    # 2. Inspect recent conversation history (last 3 user messages)
    if history_messages:
        for msg in reversed(history_messages[-4:]):
            if msg.get("role") == "user":
                hist_intent = parse_student_intent(msg.get("content", ""))
                if hist_intent.class_level and effective_class in (
                    None,
                    int(profile.get("class_level", 8))
                    if "effective_class" == "effective_class"
                    else None,
                ):
                    effective_class = hist_intent.class_level
                if hist_intent.subject and effective_subject in (
                    None,
                    int(profile.get("class_level", 8))
                    if "effective_subject" == "effective_class"
                    else None,
                ):
                    effective_subject = hist_intent.subject
                if hist_intent.chapter and effective_chapter in (
                    None,
                    int(profile.get("class_level", 8))
                    if "effective_chapter" == "effective_class"
                    else None,
                ):
                    effective_chapter = hist_intent.chapter
                if hist_intent.exercise_label and effective_exercise in (
                    None,
                    int(profile.get("class_level", 8))
                    if "effective_exercise" == "effective_class"
                    else None,
                ):
                    effective_exercise = hist_intent.exercise_label
                if hist_intent.question_no and effective_qno in (
                    None,
                    int(profile.get("class_level", 8))
                    if "effective_qno" == "effective_class"
                    else None,
                ):
                    effective_qno = hist_intent.question_no
                if hist_intent.subpart and effective_subpart in (
                    None,
                    int(profile.get("class_level", 8))
                    if "effective_subpart" == "effective_class"
                    else None,
                ):
                    effective_subpart = hist_intent.subpart
                if hist_intent.subsection and effective_subsection is None:
                    effective_subsection = hist_intent.subsection

    # 2b. UI class selector (class_override) beats history/profile.
    # It was never passed in, so the demo profile class 8 silently
    # overrode the student's selected class (audit: class
    # substitution for every class except 8).
    if class_override is not None:
        try:
            _co = int(class_override)
            if 6 <= _co <= 10:
                effective_class = _co
        except (TypeError, ValueError) as _exc:
            logging.getLogger(__name__).debug("suppressed: %s", _exc)

    # 3. Explicit current message ALWAYS overrides
    if current_intent.class_level is not None:
        effective_class = current_intent.class_level
    if current_intent.subject is not None:
        effective_subject = current_intent.subject
    if current_intent.chapter is not None:
        effective_chapter = current_intent.chapter
    if current_intent.exercise_label is not None:
        effective_exercise = current_intent.exercise_label
    if current_intent.question_no is not None:
        effective_qno = current_intent.question_no
    if current_intent.subpart is not None:
        effective_subpart = current_intent.subpart
    if current_intent.subsection is not None:
        effective_subsection = current_intent.subsection

    if effective_exercise == "অনুশীলনী" and effective_chapter:
        effective_exercise = f"অনুশীলনী {effective_chapter}"

    return {
        "class_level": effective_class,
        "subject": effective_subject,
        "chapter": effective_chapter,
        "exercise_label": effective_exercise,
        "question_no": effective_qno,
        "subpart": effective_subpart,
        "subsection": effective_subsection,
    }


async def rewrite_conversational_query(
    raw_query: str,
    history_messages: list[dict[str, Any]] | None = None,
    effective_scope: dict[str, Any] | None = None,
    db: Any | None = None,
) -> str:
    """Rewrites anaphoric or incomplete conversational follow-up queries into self-contained search queries.

    Resolves 'its the last chapter of math' dynamically from PostgreSQL `chapters` table.
    """
    import logging

    logger = logging.getLogger(__name__)

    q_clean = normalize_digits(raw_query).strip()
    q_lower = q_clean.lower()
    scope = effective_scope or {}

    # Case -1: Language-switch / repeat follow-up ("In bangla",
    # "বাংলায় বলো", "abar bolo", "bujhlam na"): same topic as the
    # previous user question, never a fresh subject search.
    _followup_re = (
        r"(?:please\s+)?(?:in\s+)?(?:bangla|english|banglish)(?:\s*(?:te|tay|y|e))?"
        r"(?:\s+(?:bolo|dao|explain|likho|answer|kore\s+dao))?"
        r"|(?:banglay|bangla\s+te|english\s+e|banglish\s+e|বাংলায়|বাংলাতে|ইংরেজিতে)"
        r"(?:\s+(?:বলো|বলুন|দাও|explain|bolo|dao))?"
        r"|(?:abar|aro)\s+(?:bolo|dao|bujhiye\s+dao)|bujhlam\s+na"
        r"|আবার\s*(?:বলো|বুঝিয়ে\s+বলো)|বুঝলাম\s+না|example\s+dao|উদাহরণ\s+দাও"
    )
    _q_stripped = re.sub(r"^\s*\[[^\]]*\]\s*", " ", q_lower)
    _q_stripped = re.sub(r"\([^)]*\)\s*$", " ", _q_stripped).strip(" \t\r\n।.!?,")
    if history_messages and re.fullmatch(_followup_re, _q_stripped):
        for msg in reversed(history_messages):
            if msg.get("role") == "user":
                prev_text = str(msg.get("content", "")).strip()
                if prev_text and not re.fullmatch(_followup_re, prev_text.lower().strip(" .!?।")):
                    logger.info("Rewrite follow-up query: '%s' -> '%s'", raw_query, prev_text)
                    return prev_text

    # Case 0: Retry triggers ("Try again", "আবার চেষ্টা করো")
    retry_triggers = ["try again", "আবার চেষ্টা করো", "আবার চেষ্টা কর", "retry", "আবার বলো", "আবার বলো তো"]
    if q_lower in retry_triggers and history_messages:
        for msg in reversed(history_messages):
            if msg.get("role") == "user":
                prev_text = str(msg.get("content", "")).strip()
                if prev_text.lower() not in retry_triggers:
                    logger.info("Rewrite retry query: '%s' -> '%s'", raw_query, prev_text)
                    return prev_text

    # Case 1: Ordinal follow-up ("and the second one?", "দ্বিতীয়টি?",
    # "and question 2?"). The WHOLE query must be the ordinal
    # reference, with a real exercise scope from history: a bare
    # search for "third" rewrote "Explain Newton's third law" (and
    # "নিউটনের তৃতীয় সূত্র") into a math exercise question, so the
    # heading index never saw the concept and no textbook citation
    # was produced.
    _ord_lead = (
        r"(?:(?:and|now|then|please|what\s+about|how\s+about|explain|"
        r"tell\s+me|show\s+me|give\s+me|solve|আর|এবার|তাহলে)\s+)*"
    )
    _ord_tail = (
        r"(?:\s*(?:one|question|no|number|ta|ti|টা|টি|নম্বর|প্রশ্ন)){0,2}"
        r"(?:\s+(?:please|explain|bolo|dao|বলো|দাও|বুঝিয়ে\s+দাও|বুঝিয়ে\s+দাও))?"
    )
    ord_match = re.fullmatch(
        _ord_lead + r"(?:the\s+)?(first|second|third|fourth|fifth|1st|2nd|3rd|4th|5th|"
        r"প্রথম|দ্বিতীয়|দ্বিতীয়|তৃতীয়|তৃতীয়|চতুর্থ|পঞ্চম)" + _ord_tail,
        _q_stripped,
    )
    num_match = None
    if not ord_match:
        num_match = re.fullmatch(
            _ord_lead + r"(?:question|no|number|প্রশ্ন)\s*([1-5])" + _ord_tail,
            _q_stripped,
        )
    if (
        (ord_match or num_match)
        and history_messages
        and (scope.get("chapter") or scope.get("exercise_label"))
    ):
        ord_map = {
            "first": 1,
            "1st": 1,
            "প্রথম": 1,
            "second": 2,
            "2nd": 2,
            "দ্বিতীয়": 2,
            "দ্বিতীয়": 2,
            "third": 3,
            "3rd": 3,
            "তৃতীয়": 3,
            "তৃতীয়": 3,
            "fourth": 4,
            "4th": 4,
            "চতুর্থ": 4,
            "fifth": 5,
            "5th": 5,
            "পঞ্চম": 5,
        }
        if ord_match:
            target_qno = ord_map.get(ord_match.group(1), 2)
        elif num_match:
            target_qno = int(num_match.group(1))
        else:
            target_qno = 2
        rewritten = f"Class {scope.get('class_level', 8)} {scope.get('subject') or 'math'} chapter {scope.get('chapter', 1)} exercise {scope.get('exercise_label') or 'অনুশীলনী ১'} question {target_qno}"
        logger.info("Rewrite follow-up query: '%s' -> '%s'", raw_query, rewritten)
        return rewritten

    # Case 2: Last chapter reference ("its the last chapter of math", "গণিতের শেষ অধ্যায়")
    # Queries chapters table dynamically (ORDER BY number DESC LIMIT 1)
    if any(k in q_lower for k in ["last chapter", "শেষ অধ্যায়", "শেষ অধ্যায়", "শেষের অধ্যায়"]):
        cl = scope.get("class_level", 8)
        subj = scope.get("subject", "math")
        if db is not None:
            try:
                from sqlalchemy import text

                q_sql = text("""
                    SELECT c.number, c.title
                    FROM chapters c
                    JOIN books b ON c.book_id = b.id
                    WHERE b.class_level = :cl AND (b.subject ILIKE :subj OR b.title ILIKE :subj_pat)
                    ORDER BY c.number DESC
                    LIMIT 1
                """)
                res = await db.execute(
                    q_sql,
                    {
                        "cl": cl,
                        "subj": f"%{subj}%",
                        "subj_pat": "%গণিত%" if subj == "math" else f"%{subj}%",
                    },
                )
                row = res.first()
                if not row:
                    q_sql2 = text("""
                        SELECT chapter_number, title
                        FROM math_chapters
                        WHERE class_level = :cl
                        ORDER BY chapter_number DESC
                        LIMIT 1
                    """)
                    res2 = await db.execute(q_sql2, {"cl": cl})
                    row = res2.first()
                if row:
                    rewritten = f"{subj} শ্রেণি {cl} অধ্যায় {row[0]} {row[1]}"
                    logger.info(
                        "Rewrite last chapter query dynamically from DB: '%s' -> '%s'",
                        raw_query,
                        rewritten,
                    )
                    return rewritten
            except Exception as ex:
                logger.warning("Error querying dynamic last chapter: %s", ex)
                try:
                    await db.rollback()
                except Exception as _exc:
                    logging.getLogger(__name__).debug("suppressed: %s", _exc)

        rewritten = f"{subj} শ্রেণি {cl} শেষ অধ্যায়"
        logger.info("Rewrite last chapter query: '%s' -> '%s'", raw_query, rewritten)
        return rewritten

    # Case 3: Pronoun reference to formula / definition ("what is its formula?", "এর সূত্র কী?", "its formula")
    if re.search(
        r"\b(its|it's|তার|এর|এটার)\s+(formula|definition|rule|সূত্র|সংজ্ঞা|নিয়ম)\b", q_lower
    ) or any(k in q_lower for k in ["এর সূত্র", "এটার সূত্র"]):
        ch = scope.get("chapter")
        subj = scope.get("subject", "math")
        rewritten = f"{subj} অধ্যায় {ch or ''} এর প্রয়োজনীয় সূত্রাবলী ও সংজ্ঞা"
        logger.info("Rewrite pronoun query: '%s' -> '%s'", raw_query, rewritten)
        return rewritten

    # Case 4: Follow-up conversational question ("what?", "explain more", "bujhlam na", "বুঝিয়ে বলো")
    if q_lower in (
        "what?",
        "what",
        "explain more",
        "bujhlam na",
        "explain",
        "কী?",
        "কি?",
        "বুঝিয়ে বলো",
        "আরেকটু বুঝিয়ে বলো",
    ):
        cl = scope.get("class_level", 8)
        subj = scope.get("subject", "")
        ch = scope.get("chapter", "")
        scope_prefix = f"Class {cl} {subj} Chapter {ch}".strip()
        if history_messages:
            for msg in reversed(history_messages):
                if msg.get("role") == "assistant":
                    prev_asst = str(msg.get("content", "")).strip()[:100]
                    return f"{scope_prefix} Explain more about: {prev_asst}".strip()
            for msg in reversed(history_messages):
                if msg.get("role") == "user":
                    prev_user = str(msg.get("content", "")).strip()
                    return f"{scope_prefix} {prev_user}".strip()

    return raw_query
