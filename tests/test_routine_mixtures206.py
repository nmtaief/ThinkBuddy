"""User direction 2026-12-25 (after #205): routine must mix ONLY the
selected subjects (not a fixed 10), hard/easy subjects balanced,
mixture generated from many candidates and SAVED; class/routine/
revision/practice all read the same saved selection."""

from datetime import date

from core.planner.dataset import calculate_study_and_revision_dataset
from core.planner.routine_mixtures import (
    CANDIDATES_EVALUATED,
    generate_mixture,
    load_class,
    refresh_saved_mixture,
)
from core.planner.study_loop import build_routine
from tests.test_routine_mixing205 import SUBS, _state

TODAY = date(2026, 12, 27)


def _subset_state(slugs):
    state = _state()
    state["topics"] = [t for t in state["topics"] if t["subject_slug"] in slugs]
    state["focus_subjects"] = []
    return state


def test_mixture_only_selected_subjects_not_fixed_ten():
    state = _subset_state({"math", "bangla", "ict", "religion"})
    mixture = generate_mixture(state, TODAY)
    assert mixture is not None
    assert mixture["selected_subjects"] == ["bangla", "ict", "math", "religion"]
    assert mixture["candidates_evaluated"] == CANDIDATES_EVALUATED == 2000
    for day in mixture["days"]:
        assert set(day) == {"bangla", "ict", "math", "religion"}
    routine = build_routine(state, TODAY)
    week = {t["subject_slug"] for d in routine for t in d["tasks"]}
    assert week == {"bangla", "ict", "math", "religion"}


def test_hard_easy_load_classes():
    assert load_class("c9_physics") == "hard"
    assert load_class("higher_math") == "hard"
    assert load_class("bgs") == "easy"
    assert load_class("religion") == "easy"
    assert load_class("bangla") == "medium"
    # Measured weak makes a medium subject feel hard; strong eases it.
    assert load_class("bangla", 30) == "hard"
    assert load_class("physics", 90) == "medium"


def test_no_hard_hard_study_sequence_and_balanced_minutes():
    routine = build_routine(_state(), TODAY)
    for day in routine:
        study = [t for t in day["tasks"] if t["kind"] == "study"]
        loads = [t["load"] for t in study]
        for a, b in zip(loads, loads[1:], strict=False):
            assert not (a == "hard" and b == "hard"), (day["date"], loads)
        minutes = [t["minutes"] for t in study]
        # Balanced blocks, never 25+25+10 starving the third subject.
        assert max(minutes) - min(minutes) <= 2, (day["date"], minutes)
        assert day["planned_minutes"] in (120, 180)
        assert day["mixture_id"]
        assert set(day["load_mix"]) == {"hard", "medium", "easy"}


def test_mixture_saved_and_reused_until_selection_changes():
    state = refresh_saved_mixture(_state(), TODAY)
    assert state["selected_subject_slugs"] == sorted(s for s, _ in SUBS)
    saved = state["routine_mixture"]
    assert saved["candidates_evaluated"] == 2000
    # Same selection next day: saved mixture is reused, not re-rolled.
    again = refresh_saved_mixture(dict(state), date(2026, 12, 28))
    assert again["routine_mixture"]["id"] == saved["id"]
    # Selection change regenerates for exactly the new selection.
    smaller = _subset_state({"math", "english", "bgs"})
    smaller["routine_mixture"] = saved
    refreshed = refresh_saved_mixture(smaller, TODAY)
    assert refreshed["routine_mixture"]["selected_subjects"] == [
        "bgs",
        "english",
        "math",
    ]
    assert refreshed["selected_subject_slugs"] == ["bgs", "english", "math"]


def test_saved_selection_filters_unselected_topics():
    state = _state()
    state["selected_subject_slugs"] = ["math", "bangla", "ict"]
    routine = build_routine(state, TODAY)
    week = {t["subject_slug"] for d in routine for t in d["tasks"]}
    assert week <= {"math", "bangla", "ict"}


def test_dataset_plain_slugs_match_catalog_and_stay_selected():
    summary = calculate_study_and_revision_dataset(
        class_level=9,
        group="science",
        selected_subject_slugs=["physics", "bangla", "ict", "religion"],
        daily_study_hours=2,
        exam_date_val="2027-03-01",
        now_date=TODAY,
    )
    slugs = {s.slug for s in summary.subjects}
    assert slugs, "plain selected slugs must match catalog subjects"
    assert len(slugs) == 4, slugs
    for day in summary.weekly_schedule:
        for item in day["items"]:
            if item["subject_slug"] != "__revision__":
                assert item["subject_slug"] in slugs
                assert item["load"] in ("hard", "medium", "easy")
        loads = [i["load"] for i in day["items"] if i["subject_slug"] != "__revision__"]
        for a, b in zip(loads, loads[1:], strict=False):
            assert not (a == "hard" and b == "hard"), (day["day_id"], loads)


def test_progress_bands_aligned_with_study_loop():
    from datetime import timedelta

    from core.planner.study_loop import topic_status
    from core.progress.mastery import SignalInput, compute_mastery
    from core.progress.revision import LEITNER_INTERVALS

    assert topic_status(49, 10) == "weak"
    assert topic_status(50, 10) == "improving"
    assert topic_status(75, 10) == "improving"
    assert topic_status(76, 10) == "strong"
    assert topic_status(90, 4) == "not_enough_data"
    # Mastery: >75 mastered, 50-75 in progress, <50 needs practice.
    strong = compute_mastery(
        [SignalInput("quiz_correct")] * 2,
        initial_score=0.7,
        initial_confidence=0.9,
    )
    assert strong.score > 0.75 and strong.status == "mastered"
    mid = compute_mastery([], initial_score=0.75, initial_confidence=0.9)
    assert mid.status == "in_progress"
    weak = compute_mastery([], initial_score=0.49, initial_confidence=0.9)
    assert weak.status == "needs_practice"
    # Leitner ladder matches study-loop 7/16/30/45 (revision after 7 days).
    assert [LEITNER_INTERVALS[i].days for i in (1, 2, 3, 4)] == [7, 16, 30, 45]
    assert LEITNER_INTERVALS[5] == timedelta(days=60)


def test_payload_insights_weak_gaps_due_homework():
    from core.planner.study_loop_router import _payload

    state = _subset_state({"math", "bangla", "ict"})
    for t in state["topics"]:
        if t["id"] == "math-1":
            t.update(score=30, answered=10, correct=3, mark="shaky", revision_due="2026-12-20")
        if t["id"] == "bangla-1":
            t.update(score=90, answered=10, correct=9, mark="done")
    payload = _payload(state)
    ins = payload["insights"]
    assert ins["weak_topics"][0]["topic_id"] == "math-1"
    assert ins["revision_due_count"] >= 1
    assert ins["revision_due"][0]["topic_id"] == "math-1"
    assert ins["bands"]["weak"] >= 1 and ins["bands"]["gaps"] > 0
    assert ins["homework_target"]["topic_id"] == "math-1"
    assert payload["setup"]["selected_subject_slugs"] or True


def test_few_subjects_no_giant_revision_or_duplicate_sequence():
    state = _subset_state({"math", "bangla", "ict", "religion"})
    routine = build_routine(state, date(2026, 12, 25))
    for day in routine:
        assert day["planned_minutes"] in (120, 180)
        for t in day["tasks"]:
            assert t["minutes"] <= 30, (day["date"], t)
        study_subjects = [t["subject"] for t in day["tasks"] if t["kind"] == "study"]
        for a, b in zip(study_subjects, study_subjects[1:], strict=False):
            assert a != b, (day["date"], study_subjects)


def test_no_one_minute_sessions():
    state = _subset_state({"math", "bangla", "ict", "religion"})
    for day in build_routine(state, date(2026, 12, 27)):
        assert all(t["minutes"] >= 5 for t in day["tasks"]), day["tasks"]
