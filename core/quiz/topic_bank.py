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
}

_STOP = {
    "chapter", "অধ্যায়", "অধ্যায়", "unit", "lesson", "part", "the", "and",
    "of", "a", "an", "class", "শ্রেণি",
}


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
    # Unknown slug: match it verbatim so new bank subjects still work.
    return [key] if re.fullmatch(r"[a-z0-9_]+", key) else []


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
    return out[:6]


def class_level_values(class_level: int | None) -> list[str]:
    """rubric.class_level values matching a class (Drive bank is '9-10')."""
    if class_level not in (6, 7, 8, 9, 10):
        return []
    values = [str(class_level)]
    if class_level in (9, 10):
        values.append("9-10")
    return values
