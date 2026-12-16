"""Tests for Admin user list, per-user activity, and platform issues endpoints."""

from __future__ import annotations

import uuid

import pytest
from httpx import AsyncClient

from core.audit.models import AuditLog
from core.auth.models import User
from core.auth.tokens import create_access_jwt
from core.chat.models import ChatSession
from core.common.database import AsyncSessionLocal
from core.families.models import StudentProfile
from core.quiz.models import LearningSignal

CLIENT_HEADERS_WEB = {
    "X-Client-Platform": "web",
    "X-Client-Form-Factor": "desktop",
    "X-App-Version": "1.0.0",
    "X-Device-Id": "device-admin-users-01",
    "Accept-Language": "en",
}


async def create_user(
    role: str = "student",
    display_name: str = "Test User",
    email: str | None = None,
    status: str = "active",
) -> User:
    async with AsyncSessionLocal() as session:
        user = User(
            id=uuid.uuid4(),
            auth_provider="fake",
            auth_uid=f"fake:uid:{uuid.uuid4()}",
            role=role,
            status=status,
            display_name=display_name,
            email=email or f"user-{uuid.uuid4().hex[:8]}@example.com",
            phone=f"+88017{uuid.uuid4().hex[:8]}",
            locale="bn",
            onboarding_completed=(role != "student"),
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
        return user


def _headers(user: User) -> dict[str, str]:
    token = create_access_jwt(user.id, user.role)
    return {**CLIENT_HEADERS_WEB, "Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_admin_users_activity_and_issues(gateway_client: AsyncClient) -> None:
    admin = await create_user(role="admin", display_name="Panel Admin")
    student = await create_user(
        role="student", display_name="Activity Kid", email="activity.kid@example.com"
    )
    parent = await create_user(role="parent", display_name="Activity Parent")
    suspended = await create_user(role="student", display_name="Suspended Kid", status="suspended")
    headers = _headers(admin)
    student_headers = _headers(student)

    async with AsyncSessionLocal() as session:
        session.add(
            StudentProfile(
                user_id=student.id,
                class_level=8,
                medium="bn",
                school="Ideal School, Dhaka",
                daily_minutes=120,
            )
        )
        session.add(
            LearningSignal(
                student_id=student.id,
                source="quiz_wrong",
                concept_id="algebra-basics",
                weight=0.9,
                ref_id=f"sig-{uuid.uuid4().hex[:8]}",
            )
        )
        session.add(ChatSession(student_id=student.id, title="Bio revision chat"))
        session.add(
            AuditLog(
                actor_id=student.id,
                action="student.self_registered",
                target_type="user",
                target_id=str(student.id),
                meta={},
            )
        )
        await session.commit()

    # RBAC: students cannot access any of the new admin endpoints.
    for path in (
        "/v1/admin/users",
        f"/v1/admin/users/{student.id}",
        f"/v1/admin/users/{student.id}/activity",
        "/v1/admin/issues",
    ):
        res = await gateway_client.get(path, headers=student_headers)
        assert res.status_code == 403, (path, res.text)

    # User list contains all created users; role filter + search work.
    res = await gateway_client.get("/v1/admin/users?limit=200", headers=headers)
    assert res.status_code == 200, res.text
    listed = {u["id"]: u for u in res.json()}
    assert str(student.id) in listed
    assert listed[str(student.id)]["school"] == "Ideal School, Dhaka"
    assert listed[str(student.id)]["email"] == "activity.kid@example.com"

    res_students = await gateway_client.get(
        "/v1/admin/users?role=student&limit=200", headers=headers
    )
    assert res_students.status_code == 200, res_students.text
    assert all(u["role"] == "student" for u in res_students.json())
    assert str(parent.id) not in {u["id"] for u in res_students.json()}

    res_search = await gateway_client.get("/v1/admin/users?search=activity.kid", headers=headers)
    assert res_search.status_code == 200, res_search.text
    # Shared test DB may contain same-email users from earlier runs; the
    # freshly created student must be among the search hits.
    assert str(student.id) in [u["id"] for u in res_search.json()]

    # Detail counters.
    res_detail = await gateway_client.get(f"/v1/admin/users/{student.id}", headers=headers)
    assert res_detail.status_code == 200, res_detail.text
    detail = res_detail.json()
    assert detail["learning_signals_count"] == 1
    assert detail["chat_sessions_count"] == 1
    assert detail["display_name"] == "Activity Kid"

    res_404 = await gateway_client.get(f"/v1/admin/users/{uuid.uuid4()}", headers=headers)
    assert res_404.status_code == 404, res_404.text

    # Activity buckets.
    res_activity = await gateway_client.get(
        f"/v1/admin/users/{student.id}/activity", headers=headers
    )
    assert res_activity.status_code == 200, res_activity.text
    activity = res_activity.json()
    assert activity["learning_signals"][0]["source"] == "quiz_wrong"
    assert activity["chat_sessions"][0]["title"] == "Bio revision chat"
    assert activity["audit_logs"][0]["action"] == "student.self_registered"

    # Issues snapshot.
    res_issues = await gateway_client.get("/v1/admin/issues", headers=headers)
    assert res_issues.status_code == 200, res_issues.text
    issues = res_issues.json()
    assert issues["total_users"] >= 4
    assert issues["inactive_users"] >= 1  # the suspended student
    assert issues["admins_count"] >= 1
    assert any("not completed onboarding" in item for item in issues["attention_items"])
    _ = suspended


@pytest.mark.asyncio
async def test_admin_panel_pin_grants_access(
    gateway_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Server-side panel PIN (X-Admin-Panel-Pin) authorizes admin routes."""
    from core.common.config import settings

    await create_user(role="admin", display_name="Pin Bootstrap Admin")
    monkeypatch.setattr(settings, "ADMIN_PANEL_PIN", "test-pin-987654")

    # No token + correct PIN -> 200 (acts as the bootstrap admin account).
    res_ok = await gateway_client.get(
        "/v1/admin/users?limit=5",
        headers={**CLIENT_HEADERS_WEB, "X-Admin-Panel-Pin": "test-pin-987654"},
    )
    assert res_ok.status_code == 200, res_ok.text

    # Wrong PIN + no token -> 401 (unchanged unauthenticated behaviour).
    res_bad = await gateway_client.get(
        "/v1/admin/users?limit=5",
        headers={**CLIENT_HEADERS_WEB, "X-Admin-Panel-Pin": "wrong-pin"},
    )
    assert res_bad.status_code == 401, res_bad.text

    # Student token + wrong PIN -> 403 (unchanged forbidden behaviour).
    student = await create_user(role="student", display_name="Pin Student")
    res_student = await gateway_client.get(
        "/v1/admin/users?limit=5",
        headers={**_headers(student), "X-Admin-Panel-Pin": "wrong-pin"},
    )
    assert res_student.status_code == 403, res_student.text


@pytest.mark.asyncio
async def test_rag_import_endpoint(gateway_client: AsyncClient) -> None:
    """RAG import: admin/PIN upsert works; invalid table rejected; student 403."""
    from sqlalchemy import delete

    admin = await create_user(role="admin", display_name="Import Admin")
    student = await create_user(role="student", display_name="Import Student")
    book_id = uuid.uuid4()

    payload = {
        "table": "books",
        "mode": "upsert",
        "rows": [
            {
                "id": str(book_id),
                "title": "IMPORT TEST BOOK",
                "class_level": 8,
                "subject": "Mathematics",
                "medium": "bn",
            }
        ],
    }

    res_student = await gateway_client.post(
        "/v1/admin/rag/import", headers=_headers(student), json=payload
    )
    assert res_student.status_code == 403, res_student.text

    res = await gateway_client.post("/v1/admin/rag/import", headers=_headers(admin), json=payload)
    assert res.status_code == 200, res.text
    assert res.json()["count"] == 1
    assert res.json()["table"] == "books"

    # Upsert is idempotent by id.
    res2 = await gateway_client.post("/v1/admin/rag/import", headers=_headers(admin), json=payload)
    assert res2.status_code == 200, res2.text

    res_bad = await gateway_client.post(
        "/v1/admin/rag/import",
        headers=_headers(admin),
        json={"table": "users", "mode": "upsert", "rows": []},
    )
    assert res_bad.status_code == 422, res_bad.text

    # Structural chunks table (no pre-existing model) imports via metadata.
    res_struct = await gateway_client.post(
        "/v1/admin/rag/import",
        headers=_headers(admin),
        json={
            "table": "structural_chunks",
            "mode": "upsert",
            "rows": [
                {
                    "id": str(uuid.uuid4()),
                    "book_id": str(book_id),
                    "chunk_index": 0,
                    "chunk_type": "page",
                    "context_header": "IMPORT TEST",
                    "text": "test structural text",
                    "raw_text": "test structural text",
                    "printed_page": 1,
                }
            ],
        },
    )
    assert res_struct.status_code == 200, res_struct.text
    assert res_struct.json()["count"] == 1

    # Cleanup: remove the test book so the shared dev corpus is untouched.
    from core.curriculum.models import Book

    async with AsyncSessionLocal() as session:
        await session.execute(delete(Book).where(Book.id == book_id))
        await session.commit()


@pytest.mark.asyncio
async def test_refresh_promotes_allowlisted_user(
    gateway_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """An allowlisted student becomes admin on token refresh (no fresh sign-in)."""
    from datetime import UTC, datetime, timedelta

    from core.auth.models import Session as DbSession
    from core.auth.tokens import generate_secure_token, hash_token
    from core.common.config import settings

    user = await create_user(
        role="student", display_name="Promote Me", email="promote.me@example.com"
    )
    monkeypatch.setattr(settings, "ADMIN_ALLOWLIST_EMAILS", "promote.me@example.com")

    raw_refresh = generate_secure_token(32)
    async with AsyncSessionLocal() as session:
        session.add(
            DbSession(
                user_id=user.id,
                refresh_token_hash=hash_token(raw_refresh),
                expires_at=datetime.now(UTC) + timedelta(days=7),
            )
        )
        await session.commit()

    res = await gateway_client.post(
        "/v1/auth/refresh",
        headers=CLIENT_HEADERS_WEB,
        json={"refresh_token": raw_refresh},
    )
    assert res.status_code == 200, res.text
    assert res.json()["user"]["role"] == "admin"
