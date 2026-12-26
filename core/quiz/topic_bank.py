"""Subject/chapter matching for the 14k question bank.

Bank rows carry rubric.subject as a slug (math, general_math, science,
physics, ...) and rubric.chapter as a chapter title, while routine topics
carry a display subject ("General Math", "পদার্থবিজ্ঞান") and a chapter
title. This module is the one place that maps between the two so Quiz,
Written and the daily-routine post-study MCQ all judge the same topic.
"""

from __future__ import annotations

import re

# Display name / alias -> bank subject slugs (math and general_math are
# the same NCTB subject in different banks, so both must match).
SUBJECT_ALIASES: dict[str, list[str]] = {
    "math": ["math", "general_math"],
    "general_math": ["math", "general_math"],
    "general math": ["math", "general_math"],
    "mathematics": ["math", "general_math"],
    "সাধারণ গণিত": ["math", "general_math"],
    "গণিত": ["math", "general_math"],
    "higher_math": ["higher_math"],
    "higher math": ["higher_math"],
    "উচ্চতর গণিত": ["higher_math"],
    "science": ["science"],
    "general science": ["science"],
    "সাধারণ বিজ্ঞান": ["science"],
    "বিজ্ঞান": ["science"],
    "physics": ["physics"],
    "পদার্থবিজ্ঞান": ["physics"],
    "chemistry": ["chemistry"],
    "রসায়ন": ["chemistry"],
    "biology": ["biology"],
    "জীববিজ্ঞান": ["biology"],
    "bangla": ["bangla"],
    "বাংলা": ["bangla"],
    "english": ["english"],
    "ইংরেজি": ["english"],
    "ict": ["ict"],
    "information and communication technology": ["ict"],
    "তথ্য ও যোগাযোগ প্রযুক্তি": ["ict"],
    "bgs": ["bgs"],
    "bangladesh and global studies": ["bgs"],
    "বাংলাদেশ ও বিশ্বপরিচয়": ["bgs"],
    "islam": ["islam"],
    "islam and moral education": ["islam"],
    "ইসলাম ও নৈতিক শিক্ষা": ["islam"],
    "history": ["history"],
    "history of bangladesh and world civilization": ["history"],
    "civics": ["civics"],
    "civics and citizenship": ["civics"],
    "geography": ["geography"],
    "geography and environment": ["geography"],
    "economics": ["economics"],
    "accounting": ["accounting"],
    "finance": ["finance"],
    "finance and banking": ["finance"],
    "business": ["business"],
    "business entrepreneurship": ["business"],
    "agriculture": ["agriculture"],
    "agricultural studies": ["agriculture"],
    "home_science": ["home_science"],
    "home science": ["home_science"],
    # HSC / admission subjects (shard slugs in core/hsc/data/shards)
    "business_org": ["business_org"],
    "business organisation": ["business_org"],
    "business organization": ["business_org"],
    "business organisation and management": ["business_org"],
    "gk": ["gk"],
    "general knowledge": ["gk"],
    "aptitude": ["aptitude"],
    "analytical aptitude": ["aptitude"],
    "analytical ability": ["aptitude"],
    "logic": ["logic"],
    "religion": ["islam"],
    "general_science": ["science"],
    "business_ent": ["business"],
    "english_grammar": ["english"],
    "bangla_grammar": ["bangla"],
    "বাংলা ব্যাকরণ": ["bangla"],
    "ইংরেজি ব্যাকরণ": ["english"],
    # Class 6-8 subjects Practice omitted (audit 2026-12-26). Bank rows
    # for these carry the plain slug when present; an empty pool stays
    # an honest empty result for that subject, never another subject.
    "arts": ["arts"],
    "arts and crafts": ["arts"],
    "চারু ও কারুকলা": ["arts"],
    "career": ["career"],
    "life and livelihood": ["career"],
    "জীবন ও জীবিকা": ["career"],
    "physical_education": ["physical_education"],
    "physical education": ["physical_education"],
    "শারীরিক শিক্ষা": ["physical_education"],
    "sociology": ["sociology"],
    "সমাজবিজ্ঞান": ["sociology"],
    "যুক্তিবিদ্যা": ["logic"],
}

_STOP = {
    "chapter",
    "অধ্যায়",
    "অধ্যায়",
    "unit",
    "lesson",
    "part",
    "the",
    "and",
    "of",
    "a",
    "an",
    "class",
    "শ্রেণি",
}

_CHAPTER_SYNONYMS: dict[str, list[str]] = {
    "trigonometry": ["ত্রিকোণমিতি"],
    "force": ["বল"],
    "motion": ["গতি"],
    "sets": ["সেট"],
    "set": ["সেট"],
    "function": ["ফাংশন"],
    "functions": ["ফাংশন"],
    "algebra": ["বীজগণিত"],
    "algebraic": ["বীজগণিত"],
    "geometry": ["জ্যামিতি"],
    "triangle": ["ত্রিভুজ"],
    "circle": ["বৃত্ত"],
    "area": ["ক্ষেত্রফল"],
    "series": ["ধারা"],
    "sequence": ["ধারা"],
    "logarithm": ["লগারিদম"],
    "exponent": ["সূচক"],
    "equation": ["সমীকরণ"],
    "inequality": ["অসমতা"],
    "ratio": ["অনুপাত"],
    "proportion": ["সমানুপাত"],
    "percentage": ["শতকরা"],
    "profit": ["লাভ"],
    "statistics": ["পরিসংখ্যান"],
    "probability": ["সম্ভাবনা"],
    "cell": ["কোষ"],
    "tissue": ["টিস্যু"],
    "photosynthesis": ["সালোকসংশ্লেষণ"],
    "respiration": ["শ্বসন"],
    "digestion": ["পরিপাক"],
    "blood": ["রক্ত"],
    "heart": ["হৃদ"],
    "light": ["আলো"],
    "sound": ["শব্দ"],
    "heat": ["তাপ"],
    "electricity": ["তড়িৎ", "বিদ্যুৎ"],
    "current": ["তড়িৎ"],
    "magnet": ["চুম্বক"],
    "energy": ["শক্তি"],
    "work": ["কাজ"],
    "pressure": ["চাপ"],
    "density": ["ঘনত্ব"],
    "atom": ["পরমাণু"],
    "molecule": ["অণু"],
    "acid": ["অ্যাসিড"],
    "base": ["ক্ষার"],
    "salt": ["লবণ"],
    "metal": ["ধাতু"],
    "carbon": ["কার্বন"],
    "computer": ["কম্পিউটার"],
    "internet": ["ইন্টারনেট"],
    "network": ["নেটওয়ার্ক"],
    "database": ["ডেটাবেজ"],
    "grammar": ["ব্যাকরণ"],
    "sentence": ["বাক্য"],
    "verb": ["ক্রিয়া"],
    "noun": ["বিশেষ্য"],
    "environment": ["পরিবেশ"],
    "climate": ["জলবায়ু"],
    "population": ["জনসংখ্যা"],
    "agriculture": ["কৃষি"],
    "constitution": ["সংবিধান"],
    "government": ["সরকার"],
    "market": ["বাজার"],
    "bank": ["ব্যাংক"],
    "account": ["হিসাব"],
    "journal": ["জাবেদা"],
}


def normalize_catalog_slug(subject: str | None) -> str:
    """Catalog slug -> bank subject slug.

    Routine/wizard topics carry catalog slugs for every subject
    (c9_general_math, c9_physics, c9_ict_sci, c9_bangla_hum,
    c9_general_science_bus, c11_higher_math ...), while bank rows use
    plain slugs (math, physics, ict, bangla, science). Stripping only
    in notes matching left topic quiz serving 0 for c9_general_math
    while subject=math served 20.
    """
    slug = re.sub(r"[^a-z0-9]+", "_", str(subject or "").strip().lower()).strip("_")
    slug = re.sub(r"^c\d+_", "", slug)
    slug = re.sub(r"_(sci|bus|hum)$", "", slug)
    aliases = {
        "general_math": "math",
        "maths": "math",
        "mathematics": "math",
        "general_science": "science",
        "religion": "islam",
        "business_ent": "business",
        "business_entrepreneurship": "business",
        "bangladesh_and_global_studies": "bgs",
        "information_and_communication_technology": "ict",
        "english_grammar": "english",
        "bangla_grammar": "bangla",
    }
    return aliases.get(slug, slug)


def subject_slugs(subject: str | None) -> list[str]:
    """Bank slugs for a display name or slug; [] when unknown/empty."""
    if not subject:
        return []
    key = " ".join(str(subject).strip().lower().replace("-", "_").split())
    if key in SUBJECT_ALIASES:
        return list(SUBJECT_ALIASES[key])
    spaced = key.replace("_", " ")
    if spaced in SUBJECT_ALIASES:
        return list(SUBJECT_ALIASES[spaced])
    normalized = normalize_catalog_slug(key)
    if normalized in SUBJECT_ALIASES:
        return list(SUBJECT_ALIASES[normalized])
    # Unknown slug: match it verbatim so new bank subjects still work.
    return [normalized] if re.fullmatch(r"[a-z0-9_]+", normalized) else []


def chapter_tokens(chapter: str | None) -> list[str]:
    """Meaningful tokens of a chapter/topic title for ILIKE matching."""
    if not chapter:
        return []
    text = str(chapter).lower()
    # Routine titles are "Subject — Chapter"; keep the chapter side.
    for sep in (" — ", " – ", " - "):
        if sep in text:
            text = text.rsplit(sep, 1)[-1]
            break
    tokens = re.findall(r"[0-9a-z\u0980-\u09ff]+", text)
    out: list[str] = []
    for tok in tokens:
        if tok in _STOP or tok.isdigit() or len(tok) < 3:
            continue
        if tok not in out:
            out.append(tok)
        # Routine chapter titles are often English while bank chapters
        # are Bangla: expand common terms so "Trigonometry" still finds
        # ত্রিকোণমিতিক অনুপাত instead of falling back to whole subject.
        for syn in _CHAPTER_SYNONYMS.get(tok, []):
            if syn not in out:
                out.append(syn)
    return out[:8]


def class_level_values(class_level: int | None) -> list[str]:
    """rubric.class_level values matching a class (Drive bank is '9-10')."""
    if class_level not in (6, 7, 8, 9, 10, 11, 12, 13):
        return []
    values = [str(class_level)]
    if class_level in (9, 10):
        values.append("9-10")
    return values


def generic_explanation(
    existing: str | None,
    correct_answer: str | None = None,
    chapter: str | None = None,
    subject: str | None = None,
    language: str | None = None,
) -> str:
    """Pre-added generic explanation (no AI call) for empty/weak bank text.

    Bank explanations are often just the answer itself ("খ", "42"), which
    teaches nothing. When the stored text is missing, very short, or only
    restates the correct answer, serve a template anchored on the correct
    answer + chapter so the student can revise the exact topic; the UI's
    Ask-AI option remains for a full worked explanation. Strong stored
    explanations are returned unchanged.
    """
    text = " ".join(str(existing or "").split()).strip()
    correct = " ".join(str(correct_answer or "").split()).strip()
    weak = (
        not text
        or len(text) < 40
        or (correct and text.lower().strip("।. ") == correct.lower().strip("।. "))
    )
    if not weak:
        return str(existing).strip()
    # Chapter formula hints so the fallback teaches the actual rule,
    # not only a generic 3-step template (audit P1-4).
    hint_bn = hint_en = ""
    chap = str(chapter or "")
    if any(k in chap for k in ("মুনাফা", "চক্রবৃদ্ধি")) or "interest" in chap.lower():
        hint_bn = "সূত্র: সরল মুনাফা I = Pnr; মুনাফা-আসল A = P(1+nr); চক্রবৃদ্ধি মূলধন C = P(1+r)^n (P=আসল, n=সময়, r=হার দশমিকে)। দেওয়া P, n, r বসিয়ে হিসাব করো। "
        hint_en = "Formulas: simple interest I = Pnr; amount A = P(1+nr); compound capital C = P(1+r)^n (P=principal, n=time, r=rate as decimal). Substitute the given P, n, r. "
    elif "শতকরা" in chap or "percent" in chap.lower():
        hint_bn = "সূত্র: শতকরা = (অংশ ÷ মোট) × 100। "
        hint_en = "Formula: percent = (part ÷ whole) × 100. "
    elif any(k in chap for k in ("গতি", "বল")) or any(
        k in chap.lower() for k in ("motion", "force")
    ):
        hint_bn = "সূত্র মনে করো: v = u + at, s = ut + ½at², F = ma। "
        hint_en = "Recall: v = u + at, s = ut + ½at², F = ma. "
    where_bn = f"‘{chapter}’ অধ্যায়ের" if chapter else "এই অধ্যায়ের"
    where_en = f"the chapter ‘{chapter}’" if chapter else "this chapter"
    if subject:
        where_bn += f" ({subject})"
        where_en += f" ({subject})"
    if (language or "").lower().startswith("en"):
        ans = f"The correct answer is: {correct}. " if correct else ""
        return (
            f"{ans}{hint_en}How to get it: (1) underline what the question asks and "
            f"the given values; (2) recall the rule/formula from {where_en} "
            "and apply it to those values; (3) match your result to the "
            "options and reject each option that breaks the rule or uses a "
            "wrong value/unit. Still stuck? Use Ask AI for the full working."
        )
    ans = f"সঠিক উত্তর: {correct}। " if correct else ""
    return (
        f"{ans}{hint_bn}কীভাবে পাবে: (১) প্রশ্নে কী চাওয়া হয়েছে আর দেওয়া মানগুলো "
        f"দাগ দাও; (২) {where_bn} নিয়ম/সূত্রটি মনে করে সেই মানে বসাও; "
        "(৩) ফলাফল অপশনের সঙ্গে মেলাও, আর যে অপশন নিয়ম ভাঙে বা ভুল "
        "মান/একক ব্যবহার করে তা বাদ দাও। তবু আটকে গেলে Ask AI দিয়ে "
        "পুরো সমাধান নাও।"
    )
