"""Deterministic Banglish, Bangla Variant, and Unicode Query Normalizer."""

from __future__ import annotations

import re
import unicodedata

# Common Banglish-to-Bangla/English NCTB curriculum aliases
BANGLISH_ALIASES: dict[str, str] = {
    "kosh bivajon": "কোষ বিভাজন Cell Division",
    "kosh bibhajon": "কোষ বিভাজন Cell Division",
    "alor protifolon": "আলোর প্রতিফলন Reflection of Light",
    "alor protisaron": "আলোর প্রতিসরণ Refraction of Light",
    "alo": "আলো Light",
    "munafa": "মুনাফা Profit",
    "chokrobriddhi munafa": "চক্রবৃদ্ধি মুনাফা Compound Profit",
    "britto": "বৃত্ত Circle",
    "porimap": "পরিমাপ Measurement",
    "porimiti": "পরিমিতি Mensuration",
    "porisongkhan": "পরিসংখ্যান Statistics",
    "pithagoras": "পিথাগোরাসের উপপাদ্য Pythagoras Theorem",
    "pythagoras": "পিথাগোরাসের উপপাদ্য Pythagoras Theorem",
    "set o function": "সেট ও ফাংশন Set and Function",
    "rasayanik bikriya": "রাসায়নিক বিক্রিয়া Chemical Reaction",
    "paddartho": "পদার্থ Matter",
    "shokti": "শক্তি Energy",
    "tothyo o upatto": "তথ্য ও উপাত্ত Information and Data",
    "somikoron": "সমীকরণ Equation",
    "trikonomiti": "ত্রিকোণমিতি Trigonometry",
    "trigonmiti": "ত্রিকোণমিতি Trigonometry",
    "choturvuj": "চতুর্ভুজ Quadrilaterals",
    "trivuj": "ত্রিভুজ Triangle",
    "bastob songkha": "বাস্তব সংখ্যা Real Numbers",
    "mulod songkha": "মূলদ ও অমূলদ সংখ্যা Rational and Irrational Numbers",
    "suchok o logarithm": "সূচক ও লগারিদম Exponents and Logarithms",
    "pattern": "প্যাটার্ন Pattern",
    "vector": "ভেক্টর Vector",
    "measurement": "পরিমাপ একক Measurement Unit",
    "units": "একক পরিমাপ Unit",
    "language movement": "ভাষা আন্দোলন ১৯৫২ Language Movement",
    "five pillars": "ইসলামের স্তম্ভ কালেমা নামাজ রোজা হজ যাকাত",
    "pillars of islam": "ইসলামের স্তম্ভ কালেমা নামাজ রোজা হজ যাকাত",
    "samas": "সমাস ব্যাসবাক্য",
    "sadhu": "সাধু ভাষা",
    "cholito": "চলিত ভাষা",
    "information and communication technology": "তথ্য ও যোগাযোগ প্রযুক্তি",
    "periodic table": "পর্যায় সারণি",
    "mitochondria": "মাইটোকন্ড্রিয়া",
    "mitochondrion": "মাইটোকন্ড্রিয়া",
    "acceleration": "ত্বরণ বেগ",
    "ram": "র‍্যাম মেমোরি",
    "rom": "রম মেমোরি",
    "water": "পানি জলবায়ু পরিবেশ Water",
    "photosynthesis": "সালোকসংশ্লেষণ",
    "debit": "ডেবিট হিসাববিজ্ঞান",
    "credit": "ক্রেডিট হিসাববিজ্ঞান",
    "journal": "জাবেদা হিসাববিজ্ঞান",
    "ledger": "খতিয়ান হিসাববিজ্ঞান",
    "trial balance": "রেওয়ামিল হিসাববিজ্ঞান",
    "accounting": "হিসাববিজ্ঞান ডেবিট ক্রেডিট জাবেদা",
    "bank": "ব্যাংক ফিন্যান্স ব্যাংকিং আমানত",
    "banking": "ব্যাংকিং ফিন্যান্স ব্যাংক",
    "cheque": "চেক ব্যাংক",
    "entrepreneur": "উদ্যোক্তা ব্যবসায় উদ্যোগ",
    "entrepreneurship": "উদ্যোক্তা ব্যবসায় উদ্যোগ",
    "climate": "জলবায়ু আবহাওয়া ভূগোল",
    "weather": "আবহাওয়া জলবায়ু ভূগোল",
    "geography": "ভূগোল পরিবেশ জলবায়ু",
    "demand": "চাহিদা অর্থনীতি",
    "supply": "যোগান চাহিদা অর্থনীতি",
    "economics": "অর্থনীতি চাহিদা যোগান",
    "constitution": "সংবিধান পৌরনীতি নাগরিক",
    "civics": "পৌরনীতি নাগরিকতা সংবিধান",
    "liberation war": "মুক্তিযুদ্ধ ১৯৭১ ইতিহাস",
    "1971": "১৯৭১ মুক্তিযুদ্ধ ইতিহাস",
    "history": "ইতিহাস মুক্তিযুদ্ধ বিশ্বসভ্যতা",
    "binary": "বাইনারি মেশিন কোড ডেটা",
    "number system": "বাইনারি সংখ্যা ডেটা",
    "logic gate": "লজিক গেট",
    "career": "ক্যারিয়ার শিক্ষা পেশা",
    "agriculture": "কৃষি শিক্ষা ফসল",
    "home science": "গার্হস্থ্য বিজ্ঞান পুষ্টি",
    "nutrition": "পুষ্টি খাদ্য গার্হস্থ্য",
    "arts and crafts": "চারু কারুকলা চিত্রাঙ্কন",
    "jabeda": "জাবেদা হিসাববিজ্ঞান",
    "uddokta": "উদ্যোক্তা ব্যবসায় উদ্যোগ",
    "uddogta": "উদ্যোক্তা ব্যবসায় উদ্যোগ",
    "jalbayu": "জলবায়ু আবহাওয়া ভূগোল",
    "abohawa": "আবহাওয়া জলবায়ু",
    "chahida": "চাহিদা অর্থনীতি",
    "jogan": "যোগান অর্থনীতি",
    "songbidhan": "সংবিধান পৌরনীতি",
    "saloksongshleshon": "সালোকসংশ্লেষণ",
    "muktijuddho": "মুক্তিযুদ্ধ ১৯৭১ ইতিহাস",
    "charupath": "চারুপাঠ বাংলা",
    "anandapath": "আনন্দপাঠ বাংলা",
    "saptoborna": "সপ্তবর্ণা বাংলা",
    "truthfulness": "সত্যবাদিতা সত্যবাদী সত্য মিথ্যা ইসলাম",
    "sotobadita": "সত্যবাদিতা সত্য ইসলাম",
    "rivers": "নদী পদ্মা মেঘনা যমুনা বাংলাদেশ",
    "nodi": "নদী বাংলাদেশ",
    "bgs": "বাংলাদেশ ও বিশ্বপরিচয়",
    "bishwo porichoy": "বাংলাদেশ ও বিশ্বপরিচয়",
    "sharirik shikkha": "শারীরিক শিক্ষা",
    "physical education": "শারীরিক শিক্ষা",
    "kormo o jibonmukhi": "কর্ম ও জীবনমুখী শিক্ষা",
    "onushiloni": "অনুশীলনী",
    "oddhay": "অধ্যায়",
    "pristha": "পৃষ্ঠা",
    "proshno": "প্রশ্ন",
    "salokshongshleshon": "সালোকসংশ্লেষণ",
    "goti": "গতি",
    "bol": "বল",
    "kaj khomota": "কাজ ক্ষমতা শক্তি",
    "tap": "তাপ তাপমাত্রা",
    "shobdo": "শব্দ",
    "bidyut": "বিদ্যুৎ",
    "chumbok": "চুম্বক",
    "poromanu": "পরমাণু",
    "kosh": "কোষ",
    "udbhid": "উদ্ভিদ",
    "prani": "প্রাণী",
    "khaddo": "খাদ্য পুষ্টি",
    "pushti": "পুষ্টি খাদ্য",
    "poribesh": "পরিবেশ বাস্তুতন্ত্র",
    "bastutantra": "বাস্তুতন্ত্র পরিবেশ",
    "shashon": "শাসন",
    "muktijuddho chapter": "মুক্তিযুদ্ধ",
    "bhasha andolon": "ভাষা আন্দোলন",
    "songkha": "সংখ্যা",
    "bhognangsho": "ভগ্নাংশ",
    "doshomik": "দশমিক",
    "shotkora": "শতকরা",
    "onupat": "অনুপাত",
    "somikoron solve": "সমীকরণ",
    "jyamiti": "জ্যামিতি",
    "khetrofol": "ক্ষেত্রফল",
    "ayoton": "আয়তন",
    "somoy": "সময়",
    "duratto": "দূরত্ব",
    "ucchota": "উচ্চতা",
    "summary dao": "সারসংক্ষেপ",
    "sarangsho": "সারাংশ সারসংক্ষেপ",
    "bujhai dao": "বুঝিয়ে দাও",
    "bujhiye dao": "বুঝিয়ে দাও",
    "somadhan kore dao": "সমাধান করে দাও",
    "onko": "অঙ্ক গণিত",
}

_BANGLA_VARIANT_MAP = str.maketrans(
    {
        "\u0988": "ই",  # ঈ -> ই
        "\u098a": "উ",  # ঊ -> উ
        "\u09c0": "ি",  # ী -> ি
        "\u09c2": "ু",  # ূ -> ু
        "\u09b6": "স",  # শ -> স
        "\u09b7": "স",  # ষ -> স
        "\u09df": "য",  # য় -> য
        "\u09dc": "র",  # ড় -> র
        "\u09dd": "র",  # ঢ় -> র
        "\u09a3": "ন",  # ণ -> ন
        "\u0982": "ঙ",  # ং -> ঙ
    }
)


def normalize_bangla_variants(text: str) -> str:
    """Apply Unicode NFC normalization and collapse common Bangla spelling variants."""
    if not text:
        return ""
    nfc = unicodedata.normalize("NFC", text).strip()
    # Strip chandrabindu/nukta drift and normalize phonetic variants
    no_nukta = nfc.replace("\u09bc", "").replace("\u0981", "")
    return no_nukta.translate(_BANGLA_VARIANT_MAP)


def normalize_query(query: str) -> str:
    """Normalize a student query (Bangla, English, or Banglish) for retrieval & caching."""
    if not query:
        return ""
    nfc = unicodedata.normalize("NFC", query).strip()
    lower = nfc.lower()
    expanded_parts: list[str] = [nfc]

    for banglish, canonical in BANGLISH_ALIASES.items():
        if re.search(rf"\b{re.escape(banglish)}\b", lower):
            expanded_parts.append(canonical)

    # Append the OCR/spelling-folded form so variant spellings match
    # folded index tokens (retrieval._tokens folds both sides).
    expanded_parts.append(normalize_bangla_variants(nfc))
    return " ".join(dict.fromkeys(expanded_parts))
