"""User bug 2026-12-25: routine was only Math+Physics every day,
most selected subjects never appeared in the week, and Physics ran
ch.1 + Motion + Force chapters in parallel."""

from datetime import date

from core.planner.study_loop import build_routine

SUBS = [
    ("bangla", "বাংলা"),
    ("english", "English"),
    ("math", "গণিত"),
    ("physics", "পদার্থবিজ্ঞান"),
    ("chemistry", "রসায়ন"),
    ("biology", "জীববিজ্ঞান"),
    ("higher_math", "উচ্চতর গণিত"),
    ("ict", "ICT"),
    ("bgs", "BGS"),
    ("religion", "ধর্ম"),
]


def _state():
    topics = [
        {
            "id": f"{slug}-{ch}",
            "subject": name,
            "subject_slug": slug,
            "title": f"{name} Ch{ch}",
            "mark": "not_started",
            "score": 30,
            "answered": 0,
            "exam_importance": 1.5 if slug in ("math", "physics") else 1.0,
        }
        for slug, name in SUBS
        for ch in range(1, 11)
    ]
    return {
        "daily_hours": 2,
        "focus_subjects": ["গণিত", "পদার্থবিজ্ঞান"],
        "exam_date": "2027-03-01",
        "class_level": 9,
        "topics": topics,
    }


def test_all_selected_subjects_in_week_and_mixed_days():
    routine = build_routine(_state(), date(2026, 12, 27), days=7)
    week_subjects = {t["subject"] for d in routine for t in d["tasks"]}
    assert week_subjects == {name for _, name in SUBS}
    for day in routine:
        subjects = {t["subject"] for t in day["tasks"]}
        # Never a two-subject day when 10 subjects are selected.
        assert len(subjects) >= 4, (day["date"], subjects)
        assert day["planned_minutes"] in (120, 180)


def test_one_current_chapter_per_subject():
    routine = build_routine(_state(), date(2026, 12, 27), days=7)
    chapters: dict[str, set[str]] = {}
    for day in routine:
        for t in day["tasks"]:
            chapters.setdefault(t["subject"], set()).add(t["title"])
    # Only the current (first unfinished) chapter of each subject.
    for subject, titles in chapters.items():
        assert titles == {f"{subject} Ch1"}, (subject, titles)


def test_done_chapter_advances_current():
    state = _state()
    for t in state["topics"]:
        if t["id"] == "physics-1":
            t["mark"] = "done"
            t["score"] = 80
            t["answered"] = 10
    routine = build_routine(state, date(2026, 12, 27), days=7)
    physics = {
        t["title"]
        for d in routine
        for t in d["tasks"]
        if t["subject"] == "পদার্থবিজ্ঞান" and t["kind"] == "study"
    }
    assert physics == {"পদার্থবিজ্ঞান Ch2"}
