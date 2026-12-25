"""Topper parts: per-subject sizing, routine match, progress ladder."""

from datetime import date

from core.planner.study_loop import build_routine
from core.revision.topper_parts import (
    SUBJECT_PROFILES,
    apply_part_progress,
    attach_parts_to_state,
    build_parts,
    counts_by_class_subject,
    match_part_for_topic,
    part_by_id,
    profile_for,
    render_topper_note,
)


def test_subject_profiles_cover_all_subjects():
    for subject in (
        "math",
        "higher_math",
        "physics",
        "chemistry",
        "biology",
        "bangla",
        "english",
        "bangla_grammar",
        "english_grammar",
        "bgs",
        "history",
        "civics",
        "economics",
        "accounting",
        "finance",
        "business_org",
        "logic",
        "sociology",
        "ict",
        "gk",
        "aptitude",
        "agriculture",
        "home_science",
        "geography",
        "islam",
        "science",
        "arts",
        "career",
        "physical_education",
        "business",
    ):
        assert subject in SUBJECT_PROFILES, subject
    # Numerical subjects: smaller parts, more minutes than reading ones.
    assert profile_for("math")["notes_per_part"] < profile_for("bangla")["notes_per_part"]
    assert profile_for("math")["minutes"] > profile_for("bangla")["minutes"]
    assert profile_for("bangla_grammar")["notes_per_part"] < profile_for("bangla")["notes_per_part"]


def test_parts_cover_classes_and_notes():
    counts = counts_by_class_subject()
    assert counts["6"]["notes"] == 915
    assert counts["9"]["notes"] == 3582
    assert counts["11"]["notes"] > 400
    assert counts["13"]["parts"] > 50
    part = build_parts(8, "math")[0]
    assert part_by_id(part["part_id"])["part_id"] == part["part_id"]
    assert part["minutes"] == 45
    assert len(part["note_ids"]) <= 2


def test_render_topper_note_style():
    part = build_parts(11, "physics")[0]
    md = render_topper_note(part, "bn", today=date(2026, 12, 23))
    for marker in (
        "🔵",
        "সহজ কথায়",
        "৩০ সেকেন্ডে",
        "নিজেকে যাচাই",
        "Revision",
        "2026-12-30",
        "০ AI token",
    ):
        assert marker in md, marker


def test_routine_tasks_carry_part():
    part = build_parts(8, "math")[0]
    state = {
        "class_level": 8,
        "daily_hours": 2,
        "exam_date": "2027-02-20",
        "focus_subjects": ["math"],
        "topics": [
            {
                "id": "t1",
                "subject": "math",
                "subject_slug": "math",
                "title": part["chapter"],
                "mark": "shaky",
                "score": 40,
                "answered": 0,
            }
        ],
    }
    state = attach_parts_to_state(state)
    assert state["topics"][0]["part_id"] == part["part_id"]
    routine = build_routine(state, date(2026, 12, 23), days=1)
    study = [t for t in routine[0]["tasks"] if t["kind"] == "study"]
    assert study and study[0]["part_id"] == part["part_id"]
    assert study[0]["note_ids"] == part["note_ids"]
    # Next unfinished part after progress.
    progress = apply_part_progress({}, part["part_id"], "studied", date(2026, 12, 23))
    assert progress[part["part_id"]]["revision_due"] == "2026-12-30"
    assert len(progress[part["part_id"]]["revision_dates"]) == 5
    state2 = attach_parts_to_state(state, progress)
    assert state2["topics"][0]["part_index"] == part["part_index"] + 1


def test_match_part_honest_none():
    assert match_part_for_topic({"title": "nonexistent topic xyz", "subject": "math"}, 8) is None
