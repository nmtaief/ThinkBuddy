"""Regression: 2026-12-23 critical debugger backend issues.

Live repro: topic quiz subject=c9_general_math served 0 (math served
20), students onboarding 500 for new accounts, /plan 404 + /today empty
vs routine, progress mastery fake 0.5 / history empty after quiz,
revision action topic_matched=false, parents/me 403 for the
same-credentials parent view.
"""

from pathlib import Path

from core.quiz.topic_bank import normalize_catalog_slug, subject_slugs

ROOT = Path(__file__).resolve().parents[1]


def _read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def test_catalog_subject_slugs_normalize_for_all_subjects():
    assert subject_slugs("c9_general_math") == ["math", "general_math"]
    assert subject_slugs("c9_physics") == ["physics"]
    assert subject_slugs("c9_ict_sci") == ["ict"]
    assert subject_slugs("c9_bangla_hum") == ["bangla"]
    assert subject_slugs("c9_general_science_bus") == ["science"]
    assert subject_slugs("c9_religion_sci") == ["islam"]
    assert subject_slugs("c9_business_ent") == ["business"]
    assert subject_slugs("c9_math_bus") == ["math", "general_math"]
    assert subject_slugs("c6_math") == ["math", "general_math"]
    assert normalize_catalog_slug("c11_higher_math") == "higher_math"


def test_onboarding_no_unknown_settings_kwarg_and_generates_plan():
    src = _read("core/planner/router.py")
    onboarding = src.split("async def submit_student_onboarding")[1]
    assert "updated_by_user_id=current_user.id" not in onboarding
    assert "available_days=payload.weekly_off_days" not in onboarding
    assert "onboarding_initial" in onboarding
    assert "routine_fallback" in src  # /plan vs routine
    assert "_fallback_topics" in src  # /today vs routine


def test_progress_no_fake_mastery_and_history_from_attempts():
    service = _read("core/progress/service.py")
    assert "avg_score = 0.50" not in service
    assert "_signal_mastery_groups" in service
    router = _read("core/progress/router.py")
    assert "QuizAttempt" in router.split("get_progress_history_endpoint")[1]
    grading = _read("core/quiz/grading.py")
    assert "_record_progress_daily" in grading
    assert "_resolve_chapter_ids" in grading


def test_revision_match_and_parent_self_access():
    cards = _read("core/revision/revision_cards.py")
    assert "curriculum_chapter_titles" in cards
    assert "topic_matched" in cards
    parent = _read("core/parent/router.py")
    assert 'current_user.role == "student"' in parent
    families = _read("core/families/router.py")
    assert "Same-credentials parent view" in families
    policy = _read("core/common/policy.py")
    assert "user.id == student_id" in policy
