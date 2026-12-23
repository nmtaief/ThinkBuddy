"""Regression tests for study-loop/curriculum debugger findings."""

from __future__ import annotations

import os
from datetime import date
from unittest import mock

from core.chat.cost_limit import limit_bdt, limit_message
from core.curriculum.nctb_subjects import get_subjects_for_class_and_group
from core.planner import study_loop as loop


def test_class9_10_commerce_and_arts_groups_are_not_science() -> None:
    for class_level in (9, 10):
        commerce = get_subjects_for_class_and_group(class_level, "commerce")
        arts = get_subjects_for_class_and_group(class_level, "arts")
        assert commerce and {s.group for s in commerce} == {"business_studies"}
        assert arts and {s.group for s in arts} == {"humanities"}


def _state(topics: list[dict]) -> dict:
    return {
        "topics": topics,
        "focus_subjects": [],
        "class_level": 9,
        "exam_date": "2027-03-01",
        "daily_hours": 2,
    }


def test_studied_topic_does_not_reenter_study_pool_next_day() -> None:
    topics = [
        {
            "id": "studied",
            "subject": "Math",
            "title": "Studied",
            "mark": "done",
            "score": 45,
            "answered": 0,
            "correct": 0,
            "last_studied": "2026-12-23",
            "revision_due": "2026-12-24",
            "exam_importance": 1,
        },
        {
            "id": "new",
            "subject": "Math",
            "title": "New",
            "mark": "not_started",
            "score": 30,
            "answered": 0,
            "correct": 0,
            "exam_importance": 1,
        },
    ]
    routine = loop.build_routine(_state(topics), date(2026, 12, 24), days=2)
    study_ids = [t["topic_id"] for day in routine for t in day["tasks"] if t["kind"] == "study"]
    assert "studied" not in study_ids
    assert any(
        t["topic_id"] == "studied" and t["kind"] == "revision"
        for day in routine
        for t in day["tasks"]
    )


def test_measured_strong_clears_shaky_mark() -> None:
    topic = {"id": "t", "mark": "shaky", "score": 80, "answered": 5, "correct": 4}
    updated = loop.apply_attempt(
        topic, [{"correct": True}] * 5, "quiz", date(2026, 12, 24)
    )
    assert updated["status"] == "strong"
    assert updated["mark"] == "done"


def test_malformed_cost_limit_env_falls_back_to_default_cap() -> None:
    for bad in ("abc", "", "-5", "0", "inf", "nan"):
        with mock.patch.dict(os.environ, {"AI_COST_LIMIT_BDT_MONTH": bad}):
            assert limit_bdt() == 0.15
    with mock.patch.dict(os.environ, {"AI_COST_LIMIT_BDT_MONTH": "0.30"}):
        assert limit_bdt() == 0.30
        assert "30 paisa" in limit_message("en")


def test_cost_limit_message_states_actual_cap() -> None:
    with mock.patch.dict(os.environ, {}, clear=True):
        assert "15 paisa" in limit_message("en")
        assert "১৫ পয়সা" in limit_message("bn")
        assert "15" in limit_message("en", is_demo=True)
        assert "15 paisa" not in limit_message("en", is_demo=True)
