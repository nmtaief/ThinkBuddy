"""Regression: home cycle collapsed to 1 node + generic Quick Revision.

Root cause was get_loop referencing undefined `row` (500), so the home
path fell back to a stale one-item local schedule.
"""
from datetime import date

from core.planner import study_loop as loop
from core.planner.study_loop_router import _demo_sample_state, _is_thin_demo_state


def test_demo_sample_routine_is_multi_session_cycle():
    state = _demo_sample_state()
    routine = loop.build_routine(state, date.today(), days=7)
    tasks = routine[0]["tasks"]
    assert len(tasks) >= 6
    assert len({t["subject"] for t in tasks}) >= 3
    assert {t["kind"] for t in tasks} == {"study", "revision", "quiz"}
    assert sum(t["minutes"] for t in tasks) == 120
    assert max(t["minutes"] for t in tasks) < 120


def test_thin_demo_state_detected():
    assert _is_thin_demo_state(None)
    assert _is_thin_demo_state({"topics": [{"subject": "বাংলা"}]})
    assert not _is_thin_demo_state(_demo_sample_state())


def test_single_topic_day_still_splits_into_sessions():
    state = {
        "daily_hours": 2, "focus_subjects": [],
        "topics": [{"id": "t1", "subject": "বাংলা", "title": "গদ্য",
                    "mark": "shaky", "score": 45, "answered": 0}],
    }
    tasks = loop.build_routine(state, date.today(), days=1)[0]["tasks"]
    assert len(tasks) >= 4
    assert sum(t["minutes"] for t in tasks) == 120


def test_routine_sequence_study_then_its_quiz():
    """পড়বো → কুইজ দিব: quiz immediately after its study chapter."""
    topics = []
    for i, (subj, title, mark, score) in enumerate([
        ("বাংলা", "Chapter 1", "not_started", 30),
        ("English", "Chapter 2", "not_started", 30),
        ("গণিত", "Sets and Functions", "shaky", 45),
        ("পদার্থবিজ্ঞান", "Physical Quantities", "not_started", 30),
        ("রসায়ন", "Concept of Chemistry", "shaky", 45),
        ("জীববিজ্ঞান", "Cells", "done", 70),
        ("বাংলা", "Chapter 3", "done", 70),
        ("English", "Chapter 4", "done", 70),
    ]):
        topics.append({"id": f"t{i}", "subject": subj, "title": title,
                       "mark": mark, "score": score, "answered": 0,
                       "revision_due": "2026-12-23" if mark == "done" else None})
    state = {"daily_hours": 4, "focus_subjects": [],
             "exam_date": "2027-02-20", "topics": topics}
    day = loop.build_routine(state, date(2026, 12, 23), days=1)[0]
    tasks = day["tasks"]
    assert day["planned_minutes"] == 240
    # First pair: Bangla study, then Bangla quiz on the same chapter.
    assert tasks[0]["kind"] == "study" and tasks[0]["subject"] == "বাংলা"
    assert tasks[1]["kind"] == "quiz"
    assert tasks[1]["topic_id"] == tasks[0]["topic_id"]
    # Every quiz that has a study task today sits right after it.
    for i, t in enumerate(tasks):
        if t["kind"] == "quiz":
            assert i > 0 and tasks[i - 1]["kind"] == "study"
            assert tasks[i - 1]["topic_id"] == t["topic_id"]
    # No kind is bunched: study and quiz alternate at the start.
    assert [t["kind"] for t in tasks[:4]] == ["study", "quiz", "revision", "study"]


def test_demo_routine_paired_sequence():
    routine = loop.build_routine(_demo_sample_state(), date.today(), days=1)
    tasks = routine[0]["tasks"]
    assert sum(t["minutes"] for t in tasks) == 120
    for i, t in enumerate(tasks):
        if t["kind"] == "quiz":
            assert tasks[i - 1]["kind"] == "study"
            assert tasks[i - 1]["topic_id"] == t["topic_id"]
