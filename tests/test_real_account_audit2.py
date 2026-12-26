"""Dec 26 real-account audit (2nd PDF): completion ledger, syllabus
mark persistence payload, Leitner card matching, worked explanation."""

from datetime import date

from core.planner.study_loop_router import (
    StudiedIn,
    _record_completion,
    _today_completion,
)
from core.quiz.topic_bank import generic_explanation
from core.revision.revision_cards import match_study_topic


def test_completion_ledger_idempotent_and_streak():
    today = date(2026, 12, 26)
    topic = {"id": "c8_english-8", "subject": "English", "title": "Unit Eight"}
    state = _record_completion({}, topic, "study", 30, today)
    state = _record_completion(state, topic, "study", 30, today)
    out = _today_completion(state, [{"tasks": [1, 2, 3]}], today)
    assert out["sessions_done"] == 1
    assert out["minutes"] == 30
    assert out["sessions_total"] == 3
    assert out["streak_days"] == 1


def test_studied_in_accepts_syllabus_mark():
    payload = StudiedIn(topic_id="c8_math-1", mark="shaky")
    assert payload.mark == "shaky"


def test_quick_revision_unit_eight_matches_chapter_8():
    state = {
        "class_level": 8,
        "topics": [
            {
                "id": "c8_english-8",
                "subject": "English",
                "subject_slug": "c8_english",
                "title": "Something else",
                "chapter_number": 8,
            }
        ],
    }
    matched = match_study_topic(
        state,
        {"subject": "english", "chapter": "Unit Eight", "topic": "Unit Eight", "class_level": 8},
    )
    assert matched is not None and matched["id"] == "c8_english-8"


def test_interest_explanation_has_formula():
    text = generic_explanation("", correct_answer="42", chapter="মুনাফা ও চক্রবৃদ্ধি মূলধন")
    assert "I = Pnr" in text and "C = P(1+r)^n" in text
