"""Concept-general routing + heading index (2026-12-23 user correction)."""

from core.chat.concept_index import (
    classify_buddy_query,
    heading_hint_text,
    index_meta,
    search_headings,
)
from core.chat.intent import parse_student_intent


def test_concept_questions_route_general():
    for q in [
        "Can you please explain me the formula of coulomb",
        "What is photosynthesis?",
        "Pythagoras theorem ki?",
        "saloksongshleshon kake bole",
        "সালোকসংশ্লেষণ কাকে বলে?",
        "Types of triangle explain koro",
    ]:
        assert classify_buddy_query(q, parse_student_intent(q)) == "concept_general", q


def test_explicit_book_references_route_textbook():
    for q in [
        "Class 8 math chapter 9 exercise 9.1 question 3",
        "page 42 explain koro",
        "বইয়ের ৪২ পৃষ্ঠা বুঝিয়ে দাও",
        "chapter 3 er formula dao",
    ]:
        assert classify_buddy_query(q, parse_student_intent(q)) == "textbook_explicit", q


def test_heading_index_coverage():
    meta = index_meta()
    assert meta["entries"] >= 4000
    assert meta["books"] == 67
    assert meta["kinds"]["definition"] >= 1000
    assert meta["kinds"]["formula"] >= 500


def test_coulomb_found_in_class9_physics():
    # Found cross-class as context, but never cited as the Class 8
    # student's own book; strong only for the owning class.
    matches = search_headings("formula of coulomb", class_level=8)
    assert matches and not matches[0]["strong"]
    assert matches[0]["s"] == "physics" and matches[0]["c"] == 9
    assert heading_hint_text(matches) == ""
    own = search_headings("formula of coulomb", class_level=9)
    assert own and own[0]["strong"]
    assert "স্থির বিদ্যুৎ" in heading_hint_text(own)


def test_no_false_strong_match():
    matches = search_headings("capital of France", class_level=8)
    assert not any(m["strong"] for m in matches)
