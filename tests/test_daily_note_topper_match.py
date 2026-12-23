"""Real-user Today's Note: wizard topics must match topper parts.

Regression (2026-12-23 screenshot): real login got generic personal
layer + generic card practice (accounting/agriculture/arts for a
science student). Causes: catalog slugs (c9_higher_math) and English
chapter titles never matched dataset slugs / Bangla chapters, and
practice cards were unfiltered by subject.
"""
import uuid
from datetime import date

from core.curriculum.nctb_subjects import normalize_subject_slug
from core.revision.daily_notes import build_note
from core.revision.topper_parts import attach_parts_to_state, match_part_for_topic

TODAY = date(2026, 12, 23)


def _topic(slug, number, subject, title, mark="not_started", score=30.0):
    return {"id": f"{slug}-{number}", "subject_slug": slug,
            "subject": subject, "title": title, "mark": mark,
            "score": score, "answered": 0, "correct": 0,
            "exam_importance": 1.0, "revision_due": None}


def _science_state():
    return {
        "class_level": 9, "daily_hours": 4, "exam_date": "2027-02-20",
        "focus_subjects": ["Physics"],
        "topics": [
            _topic("c9_bangla", 1, "Bangla", "Chapter 1: বাংলা Lesson 1"),
            _topic("c9_english", 1, "English", "Chapter 1: English Lesson 1"),
            _topic("c9_higher_math", 1, "Higher Mathematics",
                   "Sets and Functions"),
            _topic("c9_physics", 1, "Physics",
                   "Physical Quantities and Measurement"),
            _topic("c9_chemistry", 1, "Chemistry", "Concept of Chemistry"),
            _topic("c9_general_math", 1, "General Mathematics",
                   "Real Numbers", mark="shaky", score=45.0),
            _topic("c9_biology", 1, "Biology", "Lesson of Life & Taxonomy",
                   mark="shaky", score=45.0),
            _topic("c9_ict_sci", 1, "ICT", "Information & Communication Technology"),
        ],
    }


def test_catalog_slugs_normalize():
    assert normalize_subject_slug("c9_higher_math") == "higher_math"
    assert normalize_subject_slug("c9_ict_sci") == "ict"
    assert normalize_subject_slug("c9_general_math") == "math"
    assert normalize_subject_slug("c9_religion_sci") == "islam"
    assert normalize_subject_slug("c9_bangla_bus") == "bangla"


def test_wizard_topics_match_parts():
    for topic in _science_state()["topics"]:
        part = match_part_for_topic(topic, 9)
        assert part is not None, topic
        assert part["subject"] == normalize_subject_slug(
            topic["subject_slug"]), (topic, part)


def test_attach_parts_every_topic():
    state = attach_parts_to_state(_science_state())
    assert all(t.get("part_id") for t in state["topics"])


def test_daily_note_is_topper_parts_not_generic():
    note = build_note(
        student_id=uuid.uuid4(), display_name="Real Student",
        class_level=8,  # stale profile class; routine class 9 must win
        locale="bn", today=TODAY, state=_science_state(), progress=[],
        is_demo_sample=False, mistakes=[], style="bullet")
    md = note["markdown"]
    assert note["sections"]["topper_parts"], note["sections"]
    for marker in ("🔵", "সহজ কথায়", "নিজেকে যাচাই", "৩০ সেকেন্ডে"):
        assert marker in md, marker
    # No random-subject generic card practice for a science routine.
    for generic in ("হিসাববিজ্ঞান পরিচিতি", "কৃষি প্রযুক্তি",
                    "রং ও রঙের ব্যবহার", "মূল পয়েন্টগুলো মনে করো"):
        assert generic not in md, generic
    subjects = {p["subject"] for p in note["sections"]["topper_parts"]}
    assert subjects <= {"bangla", "english", "higher_math", "physics",
                        "chemistry", "math", "biology", "ict"}
