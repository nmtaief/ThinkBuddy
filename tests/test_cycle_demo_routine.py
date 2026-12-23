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
