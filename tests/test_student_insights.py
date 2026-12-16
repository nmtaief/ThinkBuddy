"""Profile creation (school/class/syllabus/exam date) + strength/weakness insights."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from core.common.database import AsyncSessionLocal
from core.curriculum.models import Book, Chapter
from core.families.models import StudentProfile
from core.quiz.models import AttemptItem, Question, Quiz, QuizAttempt

CLIENT_HEADERS_ANDROID = {
    "X-Client-Platform": "android",
    "X-Client-Form-Factor": "phone",
    "X-App-Version": "1.0.0",
    "X-Device-Id": "test_device_insights",
    "Accept-Language": "bn",
}


async def _register_student(gateway_client: AsyncClient) -> tuple[dict, dict]:
    phone = f"+88017{uuid.uuid4().hex[:8]}"
    res = await gateway_client.post(
        "/v1/auth/exchange",
        json={"provider_token": f"fake:phone:{phone}", "role": "student"},
        headers=CLIENT_HEADERS_ANDROID,
    )
    assert res.status_code == 200, res.text
    data = res.json()
    headers = {**CLIENT_HEADERS_ANDROID, "Authorization": f"Bearer {data['access_token']}"}
    return data, headers


@pytest.mark.asyncio
async def test_onboarding_stores_school_exam_and_marks_completed(
    gateway_client: AsyncClient,
) -> None:
    """First-login profile creation persists school/class/medium/exam date and completes onboarding."""
    data, headers = await _register_student(gateway_client)
    student_id = data["user"]["id"]
    assert data["user"]["onboarding_completed"] is False

    res = await gateway_client.post(
        "/v1/students/onboarding",
        json={
            "class_level": 8,
            "medium": "bn",
            "group": "general",
            "school": "Ideal School, Dhaka",
            "name": "Test Student",
            "age": 14,
            "religion": "islam",
            "selected_subject_slugs": [],
            "daily_study_hours": 2.5,
            "exam_name": "Half-Yearly Exam",
            "exam_date": "2026-12-25",
            "study_window_start": "18:00",
            "study_window_end": "22:00",
            "weekly_off_days": ["fri", "sat"],
        },
        headers=headers,
    )
    assert res.status_code == 200, res.text
    assert res.json()["status"] == "success"

    async with AsyncSessionLocal() as session:
        profile = (
            await session.execute(
                select(StudentProfile).where(StudentProfile.user_id == uuid.UUID(student_id))
            )
        ).scalar_one()
        assert profile.school == "Ideal School, Dhaka"
        assert profile.class_level == 8
        assert profile.medium == "bn"

    res_me = await gateway_client.get("/v1/me", headers=headers)
    assert res_me.status_code == 200, res_me.text
    assert res_me.json()["onboarding_completed"] is True
    assert res_me.json()["class_level"] == 8
    assert res_me.json()["display_name"] == "Test Student"
    assert res_me.json()["age"] == 14
    assert res_me.json()["religion"] == "islam"


@pytest.mark.asyncio
async def test_strengths_weaknesses_from_quiz_history(gateway_client: AsyncClient) -> None:
    """Quiz marks drive deterministic strength/weakness labels; snapshot persists."""
    data, headers = await _register_student(gateway_client)
    student_uuid = uuid.UUID(data["user"]["id"])

    edition = f"insights-test-{uuid.uuid4().hex[:8]}"
    async with AsyncSessionLocal() as session:
        math_book = Book(title="Math Book", class_level=8, subject="Mathematics", edition=edition)
        science_book = Book(title="Science Book", class_level=8, subject="Science", edition=edition)
        session.add_all([math_book, science_book])
        await session.flush()
        math_chapter = Chapter(
            book_id=math_book.id,
            number=1,
            title="Algebra",
            printed_page_start=1,
            printed_page_end=20,
        )
        science_chapter = Chapter(
            book_id=science_book.id,
            number=1,
            title="Photosynthesis",
            printed_page_start=1,
            printed_page_end=20,
        )
        session.add_all([math_chapter, science_chapter])
        await session.flush()
        math_q = Question(
            type="mcq",
            chapter_id=math_chapter.id,
            concept_id="algebra-basics",
            stem={"text": "2+2=?"},
        )
        science_q = Question(
            type="mcq",
            chapter_id=science_chapter.id,
            concept_id="photosynthesis-basics",
            stem={"text": "Plant food process?"},
        )
        session.add_all([math_q, science_q])
        await session.flush()
        quiz = Quiz(student_id=student_uuid, title="Insights Quiz")
        session.add(quiz)
        await session.flush()
        # Mathematics: 3/4 correct (strength); Science: 1/4 correct (weakness)
        for question, results in (
            (math_q, (True, True, True, False)),
            (science_q, (True, False, False, False)),
        ):
            attempt = QuizAttempt(
                quiz_id=quiz.id,
                student_id=student_uuid,
                state="submitted",
                attempt_token=f"tok-{uuid.uuid4().hex[:12]}",
            )
            session.add(attempt)
            await session.flush()
            for position, correct in enumerate(results, start=1):
                session.add(
                    AttemptItem(
                        attempt_id=attempt.id,
                        position=position,
                        question_id=question.id,
                        nonce=f"nonce-{uuid.uuid4().hex[:12]}",
                        is_correct=correct,
                    )
                )
        await session.commit()

    res = await gateway_client.post("/v1/progress/strengths-weaknesses/recompute", headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["insight_id"]
    assert body["strengths"] and body["strengths"][0]["subject"] == "Mathematics"
    assert body["strengths"][0]["accuracy_pct"] == 75.0
    assert body["weaknesses"] and body["weaknesses"][0]["subject"] == "Science"
    assert body["weaknesses"][0]["accuracy_pct"] == 25.0

    res_get = await gateway_client.get("/v1/progress/strengths-weaknesses", headers=headers)
    assert res_get.status_code == 200, res_get.text
    assert res_get.json()["insight_id"] == body["insight_id"]
    assert res_get.json()["computed_at"] is not None
