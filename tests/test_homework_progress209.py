"""User direction 2026-12-25 night: homework scheduled perfectly for
weak chapters, additional weak update, progress = quality (signed,
can go negative), strength only from strong work."""

from datetime import date

from core.planner.study_loop import apply_attempt, build_routine
from tests.test_routine_mixing205 import _state

TODAY = date(2026, 12, 27)


def _qs(correct, total=10):
    return [{"correct": i < correct, "difficulty": "medium"} for i in range(total)]


def _topic(score=70.0, mark="done"):
    return {
        "id": "physics-3",
        "subject": "পদার্থবিজ্ঞান",
        "subject_slug": "physics",
        "title": "গতি",
        "mark": mark,
        "score": score,
        "answered": 10,
        "correct": 7,
    }


def test_weak_attempt_negative_delta_homework_tomorrow_revision_7_days():
    t = apply_attempt(_topic(), _qs(0), "quiz", TODAY)
    assert t["score"] < 70
    assert t["score_delta"] < 0  # progress goes negative, not just slower
    assert t["previous_score"] == 70.0
    assert t["revision_due"] == "2027-01-03"  # revision only after 7 days
    assert t["homework_due"] == "2026-12-28"
    assert t["mark"] == "shaky"


def test_strong_attempt_positive_delta_clears_homework():
    weak = apply_attempt(_topic(45.0, "shaky"), _qs(1), "quiz", TODAY)
    assert weak["status"] == "weak" and weak["homework_due"]
    strong = apply_attempt(weak, _qs(10), "quiz", TODAY)
    assert strong["score_delta"] > 0
    assert "homework_due" not in strong


def test_homework_scheduled_last_inside_budget_for_weak_only():
    state = _state()
    for t in state["topics"]:
        if t["id"] == "physics-1":
            t.update(score=30.0, answered=10, correct=2, mark="shaky")
    routine = build_routine(state, TODAY)
    for day in routine:
        hw = [t for t in day["tasks"] if t["kind"] == "homework"]
        assert hw, day["date"]
        # Homework is the last sitting of the day.
        assert day["tasks"][-len(hw) :] == hw
        assert all(t["status"] == "weak" for t in hw)
        assert day["split_minutes"]["homework"] == sum(t["minutes"] for t in hw)
        assert day["planned_minutes"] in (120, 180)
        assert sum(day["split_minutes"].values()) == day["planned_minutes"]


def test_no_weak_no_homework_old_split():
    state = _state()
    routine = build_routine(state, TODAY)
    assert all(t["kind"] != "homework" for day in routine for t in day["tasks"])


def test_revision_only_after_7_days_unless_already_studied_light():
    from core.planner.study_loop import mark_studied, revision_full_eligible

    studied = mark_studied(_topic(), TODAY)
    assert studied["revision_due"] == "2027-01-03"
    assert not revision_full_eligible(studied, TODAY)
    assert revision_full_eligible(studied, date(2027, 1, 3))
    # New student, nothing already studied: no revision tasks at all.
    state = _state()
    for t in state["topics"]:
        t["mark"] = "not_started"
        t.pop("last_studied", None)
        t.pop("revision_due", None)
    routine = build_routine(state, TODAY)
    assert all(t["kind"] != "revision" for d in routine for t in d["tasks"])
    assert all(d["planned_minutes"] in (120, 180) for d in routine)
    # Already-studied chapters: light revision only (<=10% + tail).
    state2 = _state()
    routine2 = build_routine(state2, TODAY)
    for d in routine2:
        rev = sum(t["minutes"] for t in d["tasks"] if t["kind"] == "revision")
        assert rev <= 20, (d["date"], rev)
