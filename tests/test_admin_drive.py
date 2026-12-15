"""Tests for Admin Google Drive connect/export (status, OAuth callback, export)."""

from __future__ import annotations

import uuid
from urllib.parse import parse_qs, urlparse

import pytest
from httpx import AsyncClient

from core.admin import drive as drive_service
from core.auth.models import User
from core.auth.tokens import create_access_jwt
from core.common.config import settings
from core.common.database import AsyncSessionLocal

CLIENT_HEADERS_WEB = {
    "X-Client-Platform": "web",
    "X-Client-Form-Factor": "desktop",
    "X-App-Version": "1.0.0",
    "X-Device-Id": "device-drive-test-01",
    "Accept-Language": "en",
}


async def create_user(role: str = "student", display_name: str = "Test User") -> User:
    """Create and persist a test user."""
    async with AsyncSessionLocal() as session:
        user = User(
            id=uuid.uuid4(),
            auth_provider="fake",
            auth_uid=f"fake:uid:{uuid.uuid4()}",
            role=role,
            status="active",
            display_name=display_name,
            phone=f"+88017{uuid.uuid4().hex[:8]}",
            locale="bn",
        )
        session.add(user)
        await session.commit()
        await session.refresh(user)
        return user


def _headers(user: User) -> dict[str, str]:
    token = create_access_jwt(user.id, user.role)
    return {**CLIENT_HEADERS_WEB, "Authorization": f"Bearer {token}"}


def test_drive_refresh_token_encrypt_roundtrip() -> None:
    enc = drive_service.encrypt_refresh_token("refresh-token-value")
    assert enc != "refresh-token-value"
    assert drive_service.decrypt_refresh_token(enc) == "refresh-token-value"


@pytest.mark.asyncio
async def test_drive_status_rbac_and_unconfigured(
    gateway_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Students are forbidden; admins see configured=False when OAuth env is unset."""
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "")

    admin = await create_user(role="admin", display_name="Drive Admin")
    student = await create_user(role="student", display_name="Drive Student")

    res_student = await gateway_client.get("/v1/admin/drive/status", headers=_headers(student))
    assert res_student.status_code == 403

    res = await gateway_client.get("/v1/admin/drive/status", headers=_headers(admin))
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["configured"] is False
    assert body["connected"] is False
    assert body["redirect_uri"] == settings.GOOGLE_DRIVE_REDIRECT_URI

    res_connect = await gateway_client.get("/v1/admin/drive/connect", headers=_headers(admin))
    assert res_connect.status_code == 200, res_connect.text
    connect_body = res_connect.json()
    assert connect_body["configured"] is False
    assert connect_body["auth_url"] is None
    assert connect_body["message"]


@pytest.mark.asyncio
async def test_drive_connect_callback_export_disconnect_flow(
    gateway_client: AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Full flow: connect URL -> signed-state callback -> connected -> export -> disconnect."""
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_ID", "test-client-id")
    monkeypatch.setattr(settings, "GOOGLE_CLIENT_SECRET", "test-client-secret")

    async def fake_exchange(code: str) -> dict:
        assert code == "fake-auth-code"
        return {"access_token": "fake-access", "refresh_token": "fake-refresh"}

    async def fake_email(access_token: str) -> str:
        assert access_token == "fake-access"
        return "admin@example.com"

    async def fake_access_token(db, conn) -> str:
        return "fake-access"

    async def fake_ensure_folder(access_token: str, existing: str | None) -> str:
        return "drive-folder-1"

    captured: dict = {}

    async def fake_upload(access_token: str, folder_id: str, filename: str, payload: dict) -> dict:
        captured["filename"] = filename
        captured["payload"] = payload
        return {
            "id": "file-123",
            "name": filename,
            "webViewLink": "https://drive.google.com/file/d/file-123/view",
        }

    monkeypatch.setattr(drive_service, "exchange_code", fake_exchange)
    monkeypatch.setattr(drive_service, "fetch_google_email", fake_email)
    monkeypatch.setattr(drive_service, "get_access_token", fake_access_token)
    monkeypatch.setattr(drive_service, "ensure_folder", fake_ensure_folder)
    monkeypatch.setattr(drive_service, "upload_json", fake_upload)

    admin = await create_user(role="admin", display_name="Drive Admin 2")
    student = await create_user(role="student", display_name="Drive Kid")
    headers = _headers(admin)

    # 1. Connect URL points at Google with drive.file scope + signed state.
    res_connect = await gateway_client.get(
        "/v1/admin/drive/connect",
        headers=headers,
        params={"return_to": "https://thinkbuddy-web.vercel.app"},
    )
    assert res_connect.status_code == 200, res_connect.text
    auth_url = res_connect.json()["auth_url"]
    qs = parse_qs(urlparse(auth_url).query)
    assert qs["client_id"] == ["test-client-id"]
    assert qs["scope"] == ["https://www.googleapis.com/auth/drive.file"]
    assert qs["redirect_uri"] == [settings.GOOGLE_DRIVE_REDIRECT_URI]
    state = qs["state"][0]
    payload = drive_service.verify_state(state)
    assert payload is not None
    assert payload["admin_id"] == str(admin.id)
    assert payload["return_to"] == "https://thinkbuddy-web.vercel.app"

    # 2. Bad state redirects back with drive=error.
    res_bad = await gateway_client.get(
        "/v1/admin/drive/callback",
        headers=CLIENT_HEADERS_WEB,
        params={"code": "fake-auth-code", "state": "tampered.state"},
        follow_redirects=False,
    )
    assert res_bad.status_code == 302
    assert "drive=error" in res_bad.headers["location"]

    # 3. Valid callback stores the connection and redirects with drive=connected.
    res_cb = await gateway_client.get(
        "/v1/admin/drive/callback",
        headers=CLIENT_HEADERS_WEB,
        params={"code": "fake-auth-code", "state": state},
        follow_redirects=False,
    )
    assert res_cb.status_code == 302
    assert "drive=connected" in res_cb.headers["location"]

    res_status = await gateway_client.get("/v1/admin/drive/status", headers=headers)
    assert res_status.status_code == 200, res_status.text
    assert res_status.json()["connected"] is True
    assert res_status.json()["google_email"] == "admin@example.com"

    # 4. Export of an unknown student is a 404.
    res_missing = await gateway_client.post(
        "/v1/admin/drive/export",
        headers=headers,
        json={"student_id": str(uuid.uuid4())},
    )
    assert res_missing.status_code == 404, res_missing.text

    # 5. Export uploads profile + insights JSON to Drive.
    res_export = await gateway_client.post(
        "/v1/admin/drive/export",
        headers=headers,
        json={"student_id": str(student.id)},
    )
    assert res_export.status_code == 200, res_export.text
    body = res_export.json()
    assert body["file_id"] == "file-123"
    assert body["web_view_link"] == "https://drive.google.com/file/d/file-123/view"
    assert captured["payload"]["student_id"] == str(student.id)
    assert captured["payload"]["display_name"] == "Drive Kid"

    # 6. Disconnect clears the connection; further exports are rejected.
    res_disc = await gateway_client.delete("/v1/admin/drive", headers=headers)
    assert res_disc.status_code == 200, res_disc.text

    res_status2 = await gateway_client.get("/v1/admin/drive/status", headers=headers)
    assert res_status2.json()["connected"] is False

    res_export2 = await gateway_client.post(
        "/v1/admin/drive/export",
        headers=headers,
        json={"student_id": str(student.id)},
    )
    assert res_export2.status_code == 400, res_export2.text
    assert res_export2.json()["error"]["code"] == "DRIVE_NOT_CONNECTED"
