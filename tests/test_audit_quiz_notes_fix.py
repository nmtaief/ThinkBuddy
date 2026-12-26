"""Audit fixes: quiz answer feedback, notes front-matter/OCR/Today's Note."""

from __future__ import annotations

import uuid
from types import SimpleNamespace

from core.quiz.grading import QuizGradingService
from core.quiz.schemas import AnswerItemResponse
from core.quiz.service import _practice_feedback
from core.revision import study_notes as sn
from core.revision.daily_notes import _good_bullet


def test_ocr_clean_drops_garbage_keeps_acronyms_and_formulas():
    md = "\n".join(
        [
            "- ভালো পয়েন্ট এখানে আছে বিস্তারিতভাবে।",
            "- kG -৯পরিফেরা ARCHES!",
            "- NCTB বইয়ের DNA থেকে RNA তৈরি হয়।",
            "- Fc পথ =",
            "- C=P(1+r)^n সূত্রটি চক্রবৃদ্ধি মুনাফার।",
            "- প্রকাশক: জাতীয় শিক্ষাক্রম ও পাঠ্যপুস্তক বোর্ড",
            "- ১২",
        ]
    )
    cleaned = sn.clean_note_markdown(md)
    assert "ARCHES" not in cleaned
    assert "Fc পথ" not in cleaned
    assert "প্রকাশক" not in cleaned
    assert "NCTB" in cleaned and "DNA" in cleaned
    assert "C=P(1+r)^n" in cleaned
    assert _good_bullet("NCTB বইয়ের DNA থেকে RNA তৈরি হয় বিস্তারিতভাবে।")
    assert not _good_bullet("kG -৯পরিফেরা ARCHES! Fc পথ =")


def test_session_search_and_topic_match_skip_intro_part():
    rows = sn.filter_summaries(6, q="আমাদের জীবনে কৃষি")
    assert rows and rows[0]["part"] != "ভূমিকা"
    matched = sn.match_note_for_topic(
        {"title": "আমাদের জীবনে কৃষি", "subject": "agriculture"}, 6
    )
    assert matched is not None and matched["part"] != "ভূমিকা"
    front = {
        "part": "প্রথম সংস্করণ রচনা ও সম্পাদনা ড. মো",
        "title": "প্রথম সংস্করণ রচনা ও সম্পাদনা ড. মো",
        "thin": True,
        "source_pages": [1],
    }
    content = {"part": "পাঠ-1", "title": "পাঠ-1", "thin": False, "source_pages": [6]}
    assert sn.note_quality_penalty(front) > sn.note_quality_penalty(content)


def test_practice_feedback_only_in_practice_mode():
    item = SimpleNamespace(
        _feedback={
            "correct_option_id": "opt_2",
            "correct_answer_text": "C=P(1+r)^n",
            "explanation": "চক্রবৃদ্ধি মুনাফার সূত্র।",
        }
    )
    practice = SimpleNamespace(mode="practice")
    assessed = SimpleNamespace(mode="assessed")
    assert _practice_feedback(practice, item)["correct_option_id"] == "opt_2"
    assert _practice_feedback(assessed, item) == {}
    resp = AnswerItemResponse(
        position=1, answered=True, is_correct=False, has_more=True,
        **_practice_feedback(practice, item),
    )
    assert resp.correct_answer_text == "C=P(1+r)^n"
    assert resp.explanation


class _FakeResult:
    def __init__(self, row):
        self._row = row

    def first(self):
        return self._row


class _FakeDB:
    def __init__(self, row):
        self._row = row

    async def execute(self, _stmt):
        return _FakeResult(self._row)

    def add(self, _obj):
        pass


async def test_grade_item_stashes_correct_option_and_explanation():
    question = SimpleNamespace(
        type="mcq",
        options=[
            {"id": "opt_0", "text": "I=Pnr"},
            {"id": "opt_1", "text": "C=P(1+r)^n"},
        ],
        explanation={"text": ""},
        rubric={"chapter": "মুনাফা", "subject": "math"},
        language="bn",
    )
    key = SimpleNamespace(
        correct_option_id="opt_1",
        correct_text=None,
        accepted_answers=[],
        explanation={"text": ""},
    )
    item = SimpleNamespace(
        question_id=uuid.uuid4(), answered_at=None, response=None,
        time_spent_ms=0, is_correct=None, points=0.0, is_recycled=False,
    )
    grader = QuizGradingService(_FakeDB((key, question)))  # type: ignore[arg-type]
    assert await grader.grade_item(item, {"selected_option_id": "opt_0"}, 1000) is False
    assert item._feedback["correct_option_id"] == "opt_1"
    assert item._feedback["correct_answer_text"] == "C=P(1+r)^n"
    assert "C=P(1+r)^n" in item._feedback["explanation"]
