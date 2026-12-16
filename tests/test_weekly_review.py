"""Weekly routine review + insights v2 (CQ, time-vs-expected, exam trend) + DeepSeek."""

from __future__ import annotations

import json
import uuid
from datetime import date, timedelta
from types import SimpleNamespace

import pytest
from httpx import AsyncClient
from sqlalchemy import select

from core.chat.llm import OpenRouterGateway
from core.common.database import AsyncSessionLocal
from core.curriculum.models import Book, Chapter
from core.families.models import StudentProfile
from core.planner.models import Plan, PlanDay, StudySetup, SyllabusItem, Task
from core.quiz.models import AttemptItem, BroadSubmission, Question, Quiz, QuizAttempt

CLIENT_HEADERS_ANDROID = {
    "X-Client-Platform": "android",
    "X-Client-Form-Factor": "phone",
    "X-App-Version": "1.0.0",
    "X-Device-Id": "test_device_weekly",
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


async def _seed_student_data(student_uuid: uuid.UUID) -> dict:
    """Seed books/chapters/questions/attempts (MCQ+CQ+assessed), setup, tasks."""
    edition = f"weekly-test-{uuid.uuid4().hex[:8]}"
    async with AsyncSessionLocal() as session:
        math_book = Book(title="Math Book W", class_level=8, subject="Mathematics", edition=edition)
        science_book = Book(
            title="Science Book W", class_level=8, subject="Science", edition=edition
        )
        session.add_all([math_book, science_book])
        await session.flush()
        math_chapter = Chapter(
            book_id=math_book.id,
            number=1,
            title="Algebra W",
            printed_page_start=1,
            printed_page_end=20,
        )
        science_chapter = Chapter(
            book_id=science_book.id,
            number=1,
            title="Photo W",
            printed_page_start=1,
            printed_page_end=20,
        )
        session.add_all([math_chapter, science_chapter])
        await session.flush()

        math_q = Question(
            type="mcq",
            chapter_id=math_chapter.id,
            concept_id="algebra-w",
            stem={"text": "2+2=?"},
            difficulty=0.5,
        )
        science_q = Question(
            type="mcq",
            chapter_id=science_chapter.id,
            concept_id="photo-w",
            stem={"text": "Plant?"},
            difficulty=0.5,
        )
        cq_q = Question(
            type="broad",
            chapter_id=science_chapter.id,
            concept_id="photo-deep-w",
            stem={"text": "Explain photosynthesis"},
            difficulty=0.8,
        )
        session.add_all([math_q, science_q, cq_q])
        await session.flush()

        quiz = Quiz(student_id=student_uuid, title="Weekly Quiz")
        session.add(quiz)
        await session.flush()

        async def add_attempt(question, results, *, times_ms, mode="practice"):
            attempt = QuizAttempt(
                quiz_id=quiz.id,
                student_id=student_uuid,
                state="submitted",
                mode=mode,
                attempt_token=f"tok-{uuid.uuid4().hex[:12]}",
            )
            session.add(attempt)
            await session.flush()
            items = []
            for pos, (correct, tms) in enumerate(zip(results, times_ms, strict=True), start=1):
                item = AttemptItem(
                    attempt_id=attempt.id,
                    position=pos,
                    question_id=question.id,
                    nonce=f"nonce-{uuid.uuid4().hex[:12]}",
                    is_correct=correct,
                    time_spent_ms=tms,
                )
                session.add(item)
                items.append(item)
            await session.flush()
            return attempt, items

        # Math: 3/4 correct but slow (180s each vs ~60s expected) -> still strength, slow label.
        await add_attempt(
            math_q, (True, True, True, False), times_ms=(180_000, 170_000, 190_000, 180_000)
        )
        # Science MCQ: 1/4 correct and rushed (10s each) -> weakness, rushed label.
        await add_attempt(
            science_q, (True, False, False, False), times_ms=(10_000, 9_000, 11_000, 10_000)
        )
        # Science CQ broad submission with low AI score (3/10).
        cq_attempt, cq_items = await add_attempt(
            cq_q, (None,), times_ms=(300_000,), mode="practice"
        )
        session.add(
            BroadSubmission(attempt_item_id=cq_items[0].id, ai_score=3.0, status="ai_reviewed")
        )
        # Assessed exam attempt: 1/2 correct.
        await add_attempt(science_q, (True, False), times_ms=(50_000, 55_000), mode="assessed")

        # Study setups + syllabus weights (weekly review adjusts these).
        async def add_setup(subject, chapter):
            setup = StudySetup(
                student_id=student_uuid,
                subject=subject,
                exam_name="Half-Yearly",
                exam_date=date.today() + timedelta(days=30),
                set_by_user_id=student_uuid,
            )
            session.add(setup)
            await session.flush()
            item = SyllabusItem(
                setup_id=setup.id, chapter_id=chapter.id, custom_order=1, weight=1.0
            )
            session.add(item)
            await session.flush()
            return setup, item

        math_setup, math_item = await add_setup("Mathematics", math_chapter)
        science_setup, science_item = await add_setup("Science", science_chapter)

        # Profile + last-7-days tasks: planned 600m, completed 200m (rate 0.33).
        # Exchange already created a profile; update it in place.
        profile = await session.get(StudentProfile, student_uuid)
        if profile is None:
            profile = StudentProfile(
                user_id=student_uuid,
                class_level=8,
                medium="bn",
                school="Weekly Test School",
                daily_minutes=120,
            )
            session.add(profile)
        else:
            profile.daily_minutes = 120
            profile.school = "Weekly Test School"
        plan = Plan(
            setup_id=science_setup.id, student_id=student_uuid, version=1, reason="weekly_seed"
        )
        session.add(plan)
        await session.flush()
        for offset, minutes, status in ((0, 200, "done"), (1, 200, "todo"), (2, 200, "todo")):
            day = PlanDay(
                plan_id=plan.id, date=date.today() - timedelta(days=offset), planned_minutes=minutes
            )
            session.add(day)
            await session.flush()
            session.add(
                Task(
                    plan_day_id=day.id,
                    student_id=student_uuid,
                    type="study",
                    est_minutes=minutes,
                    status=status,
                )
            )
            await session.flush()
        await session.commit()
        return {
            "math_item_id": math_item.id,
            "science_item_id": science_item.id,
        }


@pytest.mark.asyncio
async def test_insights_v2_cq_time_exam(gateway_client: AsyncClient) -> None:
    data, headers = await _register_student(gateway_client)
    student_uuid = uuid.UUID(data["user"]["id"])
    await _seed_student_data(student_uuid)

    res = await gateway_client.post("/v1/progress/strengths-weaknesses/recompute", headers=headers)
    assert res.status_code == 200, res.text
    body = res.json()

    subjects = {s["subject"]: s for s in body["subjects"]}
    assert subjects["Mathematics"]["accuracy_pct"] == 75.0
    assert subjects["Mathematics"]["time_label"] == "slow"
    assert subjects["Science"]["time_label"] == "rushed"
    assert subjects["Science"]["cq_count"] == 1
    assert subjects["Science"]["cq_accuracy_pct"] == 30.0
    assert subjects["Science"]["exam_accuracy_pct"] == 50.0
    assert body["exam_summary"]["assessed_attempts"] >= 1
    assert body["totals"]["cq_attempts"] == 1


@pytest.mark.asyncio
async def test_weekly_review_adjusts_routine(
    gateway_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    data, _headers = await _register_student(gateway_client)
    student_uuid = uuid.UUID(data["user"]["id"])
    seeded = await _seed_student_data(student_uuid)

    class FakeGateway:
        async def generate_chat(
            self, messages, model=None, timeout=30.0, tools=None, tool_executor=None
        ):
            payload = {
                "summary_bn": "সাপ্তাহিক সারাংশ",
                "summary_en": "Focus on Science this week.",
                "focus_subjects": ["Science"],
                "actions": ["Practice photosynthesis daily"],
            }
            return SimpleNamespace(content=json.dumps(payload), model="deepseek-chat")

    async def fake_gateway(db=None):
        return FakeGateway()

    async def fake_regen(
        db=None,
        student_id=None,
        reason="regeneration",
        trigger_setup_id=None,
        future_only=False,
        **kw,
    ):
        return None, 42

    monkeypatch.setattr("core.progress.weekly_review.get_active_llm_gateway", fake_gateway)
    monkeypatch.setattr("core.planner.router.execute_student_plan_regeneration", fake_regen)

    from core.progress.weekly_review import run_weekly_review

    async with AsyncSessionLocal() as session:
        result = await run_weekly_review(session, student_uuid)

    assert result["applied"] is True
    assert result["plan_version"] == 42
    # Completion 200/600 -> daily minutes 120 -> 100 (x0.85 rounded to 5).
    assert result["daily_minutes_before"] == 120
    assert result["daily_minutes_after"] == 100
    # Science weak chapter weight up, Math strong chapter weight down.
    changes = {c["chapter_id"]: c for c in result["weight_changes"]}
    assert result["ai_summary"]["fallback"] is False
    assert result["ai_summary"]["focus_subjects"] == ["Science"]

    async with AsyncSessionLocal() as session:
        profile = (
            await session.execute(
                select(StudentProfile).where(StudentProfile.user_id == student_uuid)
            )
        ).scalar_one()
        assert profile.daily_minutes == 100
        math_item = await session.get(SyllabusItem, seeded["math_item_id"])
        science_item = await session.get(SyllabusItem, seeded["science_item_id"])
        assert math_item.weight == 0.7
        assert science_item.weight == 1.5
    _ = changes


def test_deepseek_payload_and_base_resolution(monkeypatch: pytest.MonkeyPatch) -> None:
    gateway = OpenRouterGateway(
        primary_model="deepseek-chat",
        fallback_model=None,
        api_key="x",
        api_base="https://api.deepseek.com",
        temperature=0.3,
    )
    payload = gateway._build_payload("deepseek-chat", [{"role": "user", "content": "hi"}])
    assert "provider" not in payload
    assert "options" not in payload
    assert payload["model"] == "deepseek-chat"


@pytest.mark.asyncio
async def test_deepseek_base_url_from_provider(monkeypatch: pytest.MonkeyPatch) -> None:
    from core.chat.llm import get_active_llm_gateway

    config = SimpleNamespace(
        is_enabled=True,
        api_key="sk-test",
        llm_provider="deepseek",
        api_base=None,
        primary_model="deepseek-chat",
        fallback_model=None,
        temperature=0.3,
    )

    class FakeResult:
        def scalar_one_or_none(self):
            return config

    class FakeDB:
        async def execute(self, stmt):
            return FakeResult()

    gateway = await get_active_llm_gateway(FakeDB())
    assert gateway is not None
    assert gateway.api_base == "https://api.deepseek.com"
