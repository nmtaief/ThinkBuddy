"""Bangladesh academic calendar: weekend, public holidays, institution.

Weekend is Friday+Saturday. Fixed-date national holidays are computed
every year; religious (moon-sighting) holidays are dated entries for
2026/2027 from public govt holiday lists and can be overridden/extended
without a code change via BD_HOLIDAYS_JSON env:
  {"2027-03-10": "Eid-ul-Fitr", ...}  (merged over the built-ins)

Institution by class: 6-10 school, 11-12 college, 13/admission none.
Holiday/weekend study time expands because there is no school/college
that day; admission students have no institution day at all, so their
flexible budget is larger (cap 12h vs 8h).
"""

from __future__ import annotations

import json
import os
from datetime import date
from typing import Any

WEEKEND_WEEKDAYS = (4, 5)  # Friday, Saturday (Mon=0)

# Fixed Gregorian-date national holidays (every year).
_FIXED = {
    (2, 21): ("Shaheed Day & International Mother Language Day",
              "শহীদ দিবস ও আন্তর্জাতিক মাতৃভাষা দিবস"),
    (3, 26): ("Independence & National Day", "স্বাধীনতা ও জাতীয় দিবস"),
    (4, 14): ("Pohela Boishakh", "পহেলা বৈশাখ"),
    (5, 1): ("May Day", "মে দিবস"),
    (8, 5): ("July Mass Uprising Day", "জুলাই গণঅভ্যুত্থান দিবস"),
    (12, 16): ("Victory Day", "বিজয় দিবস"),
    (12, 25): ("Christmas Day", "বড়দিন"),
}

# Dated religious/executive holidays (moon-sighting may shift ±1 day).
_DATED: dict[str, tuple[str, str]] = {
    "2026-02-04": ("Shab-e-Barat", "শবে বরাত"),
    "2026-03-17": ("Shab-e-Qadr", "শবে কদর"),
    "2026-03-19": ("Eid-ul-Fitr holiday", "ঈদুল ফিতরের ছুটি"),
    "2026-03-20": ("Jumatul Bida", "জুমাতুল বিদা"),
    "2026-03-21": ("Eid-ul-Fitr", "ঈদুল ফিতর"),
    "2026-03-22": ("Eid-ul-Fitr holiday", "ঈদুল ফিতরের ছুটি"),
    "2026-03-23": ("Eid-ul-Fitr holiday", "ঈদুল ফিতরের ছুটি"),
    "2026-05-26": ("Eid-ul-Azha holiday", "ঈদুল আজহার ছুটি"),
    "2026-05-27": ("Eid-ul-Azha holiday", "ঈদুল আজহার ছুটি"),
    "2026-05-28": ("Eid-ul-Azha", "ঈদুল আজহা"),
    "2026-05-29": ("Eid-ul-Azha holiday", "ঈদুল আজহার ছুটি"),
    "2026-05-30": ("Eid-ul-Azha holiday", "ঈদুল আজহার ছুটি"),
    "2026-05-31": ("Eid-ul-Azha holiday", "ঈদুল আজহার ছুটি"),
    "2026-06-26": ("Ashura", "আশুরা"),
    "2026-09-04": ("Janmashtami", "জন্মাষ্টমী"),
    "2026-10-20": ("Durga Puja (Bijoya Dashami)", "দুর্গাপূজা (বিজয়া দশমী)"),
    "2026-11-07": ("National Revolution & Solidarity Day",
                   "জাতীয় বিপ্লব ও সংহতি দিবস"),
    "2027-01-24": ("Shab-e-Barat", "শবে বরাত"),
    "2027-03-05": ("Jumatul Bida", "জুমাতুল বিদা"),
    "2027-03-07": ("Shab-e-Qadr", "শবে কদর"),
    "2027-03-08": ("Eid-ul-Fitr holiday", "ঈদুল ফিতরের ছুটি"),
    "2027-03-09": ("Eid-ul-Fitr holiday", "ঈদুল ফিতরের ছুটি"),
    "2027-03-10": ("Eid-ul-Fitr", "ঈদুল ফিতর"),
    "2027-03-11": ("Eid-ul-Fitr holiday", "ঈদুল ফিতরের ছুটি"),
    "2027-03-12": ("Eid-ul-Fitr holiday", "ঈদুল ফিতরের ছুটি"),
    "2027-03-13": ("Eid-ul-Fitr holiday", "ঈদুল ফিতরের ছুটি"),
    "2027-05-15": ("Eid-ul-Azha holiday", "ঈদুল আজহার ছুটি"),
    "2027-05-16": ("Eid-ul-Azha holiday", "ঈদুল আজহার ছুটি"),
    "2027-05-17": ("Eid-ul-Azha", "ঈদুল আজহা"),
    "2027-05-18": ("Eid-ul-Azha holiday", "ঈদুল আজহার ছুটি"),
    "2027-05-19": ("Buddha Purnima", "বুদ্ধ পূর্ণিমা"),
    "2027-06-15": ("Ashura", "আশুরা"),
    "2027-08-15": ("Eid-e-Miladunnabi", "ঈদে মিলাদুন্নবী"),
    "2027-10-09": ("Durga Puja (Nabami)", "দুর্গাপূজা (নবমী)"),
    "2027-10-10": ("Durga Puja (Bijoya Dashami)", "দুর্গাপূজা (বিজয়া দশমী)"),
    "2027-11-07": ("National Revolution & Solidarity Day",
                   "জাতীয় বিপ্লব ও সংহতি দিবস"),
}


def _env_holidays() -> dict[str, tuple[str, str]]:
    raw = os.getenv("BD_HOLIDAYS_JSON") or ""
    if not raw:
        return {}
    try:
        data = json.loads(raw)
        return {str(k): (str(v), str(v)) for k, v in data.items()}
    except Exception:
        return {}


def holiday_on(day: date) -> tuple[str, str] | None:
    """(name_en, name_bn) if `day` is a BD public holiday, else None."""
    env = _env_holidays()
    if day.isoformat() in env:
        return env[day.isoformat()]
    if day.isoformat() in _DATED:
        return _DATED[day.isoformat()]
    return _FIXED.get((day.month, day.day))


def is_weekend(day: date) -> bool:
    return day.weekday() in WEEKEND_WEEKDAYS


def institution_for(class_level: int | None,
                    admission_candidate: bool = False) -> str:
    """school (6-10) | college (11-12) | none (admission/13)."""
    if admission_candidate or (class_level or 0) >= 13:
        return "none"
    if (class_level or 0) >= 11:
        return "college"
    return "school"


_INSTITUTION_LABEL = {
    "school": ("School", "স্কুল"),
    "college": ("College", "কলেজ"),
    "none": ("No school/college (admission)", "স্কুল/কলেজ নেই (ভর্তি)"),
}


def day_info(day: date, class_level: int | None = None,
             admission_candidate: bool = False) -> dict[str, Any]:
    institution = institution_for(class_level, admission_candidate)
    holiday = holiday_on(day)
    weekend = is_weekend(day)
    institution_open = institution != "none" and not weekend and not holiday
    label_en, label_bn = _INSTITUTION_LABEL[institution]
    if holiday:
        status_en = f"{label_en} closed — {holiday[0]}" if institution != "none" else holiday[0]
        status_bn = f"{label_bn} বন্ধ — {holiday[1]}" if institution != "none" else holiday[1]
    elif weekend:
        status_en = f"{label_en} closed — weekend" if institution != "none" else "Weekend"
        status_bn = f"{label_bn} বন্ধ — সাপ্তাহিক ছুটি" if institution != "none" else "সাপ্তাহিক ছুটি"
    elif institution == "none":
        status_en, status_bn = label_en, label_bn
    else:
        status_en, status_bn = f"{label_en} day", f"{label_bn} ডে"
    return {
        "date": day.isoformat(),
        "is_weekend": weekend,
        "is_holiday": bool(holiday),
        "holiday_name_en": holiday[0] if holiday else None,
        "holiday_name_bn": holiday[1] if holiday else None,
        "institution": institution,
        "institution_open": institution_open,
        "institution_label_en": label_en,
        "institution_label_bn": label_bn,
        "day_status_en": status_en,
        "day_status_bn": status_bn,
    }


def max_daily_hours(class_level: int | None,
                    admission_candidate: bool = False) -> float:
    return 12.0 if institution_for(class_level, admission_candidate) == "none" else 8.0


def study_minutes_for_day(state: dict[str, Any], day: date) -> int:
    """Daily budget adjusted for institution/holiday.

    Weekday with school/college: the student's chosen hours.
    Weekend/holiday (no institution): +50% (cap 8h) — the freed
    school/college time becomes study time.
    Admission (no institution ever): chosen hours are already flexible
    (cap 12h); weekend/holiday +25% for mock/revision blocks.
    """
    class_level = state.get("class_level")
    admission = bool(state.get("admission_candidate"))
    cap = max_daily_hours(class_level, admission)
    base_hours = min(cap, max(0.5, float(state.get("daily_hours") or 2)))
    info = day_info(day, class_level, admission)
    if info["institution"] == "none":
        hours = base_hours * 1.25 if (info["is_weekend"] or info["is_holiday"]) else base_hours
    elif not info["institution_open"]:
        hours = base_hours * 1.5
    else:
        hours = base_hours
    return int(round(min(cap, hours) * 60))
