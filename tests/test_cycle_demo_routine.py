"""Regression: home cycle collapsed to 1 node + generic Quick Revision.

Root cause was get_loop referencing undefined `row` (500), so the home
path fell back to a stale one-item local schedule.
"""

from datetime import date, datetime
from zoneinfo import ZoneInfo

from core.planner import study_loop as loop
from core.planner.calendar_bd import study_minutes_for_day
from core.planner.study_loop_router import _demo_sample_state, _is_thin_demo_state


def _today() -> date:
    # Demo state is built on the Dhaka date; use the same day here so
    # the test does not drift when CI (UTC) and Dhaka disagree.
    return datetime.now(ZoneInfo("Asia/Dhaka")).date()


def test_demo_sample_routine_is_multi_session_cycle():
    state = _demo_sample_state()
    today = _today()
    routine = loop.build_routine(state, today, days=7)
    tasks = routine[0]["tasks"]
    # Daily budget grows +50% on Fri/Sat weekends and BD holidays
    # (calendar_bd.study_minutes_for_day, e.g. 2026-12-25 -> 180),
    # so the total must equal that day's budget, not a fixed 120.
    expected = study_minutes_for_day(state, today)
    assert len(tasks) >= 6
    assert len({t["subject"] for t in tasks}) >= 3
    assert {"study", "revision", "quiz"} <= {t["kind"] for t in tasks}  # + homework for weak demo topics
    assert sum(t["minutes"] for t in tasks) == expected
    assert max(t["minutes"] for t in tasks) < expected


def test_thin_demo_state_detected():
    assert _is_thin_demo_state(None)
    assert _is_thin_demo_state({"topics": [{"subject": "বাংলা"}]})
    assert not _is_thin_demo_state(_demo_sample_state())


def test_single_topic_day_still_splits_into_sessions():
    state = {
        "daily_hours": 2,
        "focus_subjects": [],
        "topics": [
            {
                "id": "t1",
                "subject": "বাংলা",
                "title": "গদ্য",
                "mark": "shaky",
                "score": 45,
                "answered": 0,
            }
        ],
    }
    today = _today()
    tasks = loop.build_routine(state, today, days=1)[0]["tasks"]
    assert len(tasks) >= 4
    assert sum(t["minutes"] for t in tasks) == study_minutes_for_day(state, today)


def test_routine_sequence_study_then_its_quiz():
    """পড়বো → কুইজ দিব: quiz immediately after its study chapter."""
    topics = []
    for i, (subj, title, mark, score) in enumerate(
        [
            ("বাংলা", "Chapter 1", "not_started", 30),
            ("English", "Chapter 2", "not_started", 30),
            ("গণিত", "Sets and Functions", "shaky", 45),
            ("পদার্থবিজ্ঞান", "Physical Quantities", "not_started", 30),
            ("রসায়ন", "Concept of Chemistry", "shaky", 45),
            ("জীববিজ্ঞান", "Cells", "done", 70),
            ("বাংলা", "Chapter 3", "done", 70),
            ("English", "Chapter 4", "done", 70),
        ]
    ):
        topics.append(
            {
                "id": f"t{i}",
                "subject": subj,
                "title": title,
                "mark": mark,
                "score": score,
                "answered": 0,
                "revision_due": "2026-12-23" if mark == "done" else None,
            }
        )
    state = {"daily_hours": 4, "focus_subjects": [], "exam_date": "2027-02-20", "topics": topics}
    day = loop.build_routine(state, date(2026, 12, 23), days=1)[0]
    tasks = day["tasks"]
    assert day["planned_minutes"] == 240
    # First pair: a study (saved hard/easy mixture order decides which
    # subject opens), then its quiz on the same chapter.
    assert tasks[0]["kind"] == "study"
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
    state = _demo_sample_state()
    today = _today()
    routine = loop.build_routine(state, today, days=1)
    tasks = routine[0]["tasks"]
    assert sum(t["minutes"] for t in tasks) == study_minutes_for_day(state, today)
    for i, t in enumerate(tasks):
        if t["kind"] == "quiz":
            assert tasks[i - 1]["kind"] == "study"
            assert tasks[i - 1]["topic_id"] == t["topic_id"]
