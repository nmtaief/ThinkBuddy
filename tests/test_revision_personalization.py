"""Revision personalization: group subjects, routine order, BD calendar."""
from datetime import date

from core.planner.calendar_bd import (
    day_info, holiday_on, institution_for, study_minutes_for_day)
from core.planner.study_loop import build_routine
from core.revision.personalization import (
    allowed_subjects, group_subjects, order_personalized, subject_allowed)

TODAY = date(2026, 12, 23)  # Wednesday


def _state(group="science", cls=9):
    return {
        "class_level": cls, "group": group, "daily_hours": 2.0,
        "exam_date": "2027-03-01", "focus_subjects": [],
        "topics": [
            {"id": "c9_physics-1", "subject": "পদার্থবিজ্ঞান",
             "subject_slug": "physics", "title": "Physical Quantities and Measurement",
             "mark": "done", "score": 70, "answered": 5, "correct": 4,
             "revision_due": TODAY.isoformat(), "last_studied": "2026-12-22"},
            {"id": "c9_chemistry-1", "subject": "রসায়ন",
             "subject_slug": "chemistry", "title": "Concept of Chemistry",
             "mark": "shaky", "score": 45, "answered": 0, "correct": 0,
             "revision_due": None, "last_studied": None},
        ],
    }


def test_science_never_accounting_commerce_never_physics():
    sci = group_subjects(9, "science")
    assert subject_allowed("physics", sci)
    assert not subject_allowed("accounting", sci)
    com = group_subjects(11, "commerce")
    assert subject_allowed("accounting", com)
    assert not subject_allowed("physics", com)
    assert "science" not in group_subjects(11, "science")
    assert subject_allowed("gk", group_subjects(13, "science"))


def test_selected_subjects_authoritative():
    allowed = allowed_subjects(_state(), 9)
    assert allowed == {"physics", "chemistry"}


def test_order_due_and_yesterday_first():
    cards = [
        {"id": "a", "subject": "accounting", "chapter": "হিসাববিজ্ঞান পরিচিতি",
         "topic": "হিসাববিজ্ঞান পরিচিতি"},
        {"id": "p", "subject": "physics", "chapter": "ভৌত রাশি ও পরিমাপ",
         "topic": "ভৌত রাশি ও পরিমাপ"},
        {"id": "c", "subject": "chemistry", "chapter": "রসায়নের ধারণা",
         "topic": "রসায়নের ধারণা"},
    ]
    ordered = order_personalized(cards, _state(), 9, TODAY)
    assert ordered[0]["id"] == "p"
    assert ordered[0]["_basis"] in ("revision_due", "studied_yesterday",
                                    "yesterday_routine", "today_routine")


def test_calendar_weekend_holiday_institution():
    assert day_info(date(2026, 12, 25), 9)["is_weekend"]  # Friday
    assert holiday_on(date(2026, 12, 16))[0] == "Victory Day"
    assert holiday_on(date(2027, 3, 10))[0] == "Eid-ul-Fitr"
    assert institution_for(8) == "school"
    assert institution_for(11) == "college"
    assert institution_for(13) == "none"
    assert institution_for(12, admission_candidate=True) == "none"
    assert "College" in day_info(date(2026, 12, 23), 11)["day_status_en"]
    assert "School" in day_info(date(2026, 12, 23), 9)["day_status_en"]


def test_holiday_and_admission_minutes():
    school = {"class_level": 9, "daily_hours": 2.0}
    assert study_minutes_for_day(school, date(2026, 12, 23)) == 120
    assert study_minutes_for_day(school, date(2026, 12, 25)) == 180  # Fri+holiday
    adm = {"class_level": 13, "admission_candidate": True, "daily_hours": 10.0}
    assert study_minutes_for_day(adm, date(2026, 12, 23)) == 600
    assert study_minutes_for_day(adm, date(2026, 12, 25)) == 720  # cap 12h


def test_routine_carries_calendar():
    routine = build_routine(_state(), date(2026, 12, 25), days=1)
    assert routine[0]["is_weekend"] and routine[0]["is_holiday"]
    assert routine[0]["institution"] == "school"
    assert routine[0]["planned_minutes"] == 180
