"""Batch A audit fixes: revision quality/queue, chapter numbers, notes."""

import uuid
from datetime import date

from core.curriculum.nctb_subjects import curriculum_chapter_number
from core.planner.study_loop_router import _demo_sample_state, _payload
from core.revision.daily_notes import build_note, demo_personal_sample
from core.revision.revision_cards import load_cards, sanitize_card
from core.revision.topper_parts import match_part_for_topic


def test_demo_topics_are_real_book_chapters_with_book_numbers():
    state = _demo_sample_state()
    by_title = {t["title"]: t for t in state["topics"]}
    assert by_title["মুনাফা"]["chapter_number"] == 2
    assert by_title["খাদ্য ও পুষ্টি"]["chapter_number"] == 13
    # বল ও চাপ is not a Class 8 science chapter; it must not be seeded.
    assert "বল ও চাপ" not in by_title
    for topic in state["topics"]:
        assert (
            curriculum_chapter_number(8, topic["subject_slug"], topic["title"])
            == topic["chapter_number"]
        ), topic


def test_payload_chapter_number_from_catalog_not_id_suffix():
    state = _demo_sample_state()
    # Legacy seed id suffix was a sequence index (demo-math-1 = মুনাফা).
    state["topics"][1] = {**state["topics"][1], "id": "demo-math-1"}
    state["topics"][1].pop("chapter_number", None)
    payload = _payload(state, {})
    munafa = next(t for t in payload["topics"] if t["title"] == "মুনাফা")
    assert munafa["chapter_number"] == 2


def test_sanitize_card_drops_reread_only_and_internal_source():
    weak = {
        "id": "x",
        "front": "কৃষি — এই বিষয়ের মূল পয়েন্টগুলো মনে করো।",
        "back_points": ["বইয়ের ‘কৃষি’ অংশটি আবার পড়ে মূল ধারণাটি নিজের ভাষায় বলো।"],
        "source": "graph-v6:class8_arts:ch5",
    }
    assert sanitize_card(weak) is None
    qa = {
        "id": "y",
        "chapter": "ধবনি ও বর্ণ",
        "front": "ধবনি ও বর্ণ — এই বিষয়ের মূল পয়েন্টগুলো মনে করো।",
        "back_points": ["প্রশ্ন: ধ্বনি কাকে বলে? — উত্তর: মুখের আওয়াজ"],
        "source": "qbank:class6_10_qbank.json",
    }
    clean = sanitize_card(qa)
    assert clean is not None
    assert clean["front"] == "ধ্বনি কাকে বলে?"
    assert clean["back_points"] == ["মুখের আওয়াজ"]
    assert clean["chapter"] == "ধ্বনি ও বর্ণ"
    assert clean["source"] == "NCTB textbook"


def test_loaded_cards_have_no_weak_backs_or_internal_sources():
    cards = load_cards()
    assert cards
    for card in cards:
        assert card["back_points"]
        assert not any("আবার পড়ে" in b for b in card["back_points"])
        assert ":" not in str(card.get("source"))
        assert ".json" not in str(card.get("source"))
        assert "ধবনি" not in str(card)


def test_part_match_title_wins_over_chapter_number():
    part = match_part_for_topic(
        {
            "id": "demo-bangla-10",
            "title": "বাংলা ব্যাকরণ: ধ্বনি ও বর্ণ",
            "subject": "বাংলা",
            "subject_slug": "bangla",
            "chapter_number": 10,
        },
        8,
    )
    assert part is not None
    assert part["chapter"] == "ধ্বনি ও বর্ণ"


def _demo_note(style="bullet"):
    return build_note(
        student_id=uuid.uuid4(),
        display_name="Demo",
        class_level=8,
        locale="bn",
        today=date.today(),
        state=_demo_sample_state(),
        progress=[],
        is_demo_sample=True,
        style=style,
    )


def test_todays_note_follows_demo_routine_and_styles_differ():
    bullet = _demo_note("bullet")
    short = _demo_note("short")
    example = _demo_note("example")
    topics = " ".join(bullet["sections"]["topics"])
    assert "প্যাটার্ন" in topics
    # Off-routine hardcoded sample topics are gone.
    assert "বীজগণিতীয় সূত্র" not in bullet["markdown"]
    assert "বল ও চাপ" not in bullet["markdown"]
    assert bullet["is_demo_sample"] is True
    assert len(short["markdown"]) < len(bullet["markdown"])
    assert example["markdown"] != bullet["markdown"]


def test_demo_personal_never_calls_unmeasured_topic_strong():
    md = demo_personal_sample("bn", "bullet", _demo_sample_state())["markdown"]
    assert "প্যাটার্ন" in md  # weakest measured topic is the focus
    assert "ইতিমধ্যে শক্ত" not in md
    assert "চাপ" not in md
