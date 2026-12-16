"""Google Drive connect/export for the Admin Panel (drive.file scope).

Admin authorizes via Google OAuth (offline access); the refresh token is
stored AES-GCM-encrypted (key derived from EXPORT_ENCRYPTION_KEY) keyed by the
admin's ThinkBuddy user id. Exports upload JSON files into a "ThinkBuddy"
Drive folder visible to the admin in their own Drive.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import logging
import time
import uuid
from typing import Any

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.admin.models import GoogleDriveConnection
from core.common.config import settings
from core.families.models import StudentProfile

logger = logging.getLogger("thinkbuddy.admin.drive")

GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"  # noqa: S105 - endpoint URL, not a secret
GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo"
DRIVE_API = "https://www.googleapis.com/drive/v3"
DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3"
DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file"
DRIVE_FOLDER_NAME = "ThinkBuddy"
ALLOWED_RETURN_ORIGINS = {"https://thinkbuddy-web.vercel.app", "http://localhost:3000"}
STATE_TTL_SECONDS = 600


def _key() -> bytes:
    return hashlib.sha256((settings.EXPORT_ENCRYPTION_KEY or "").encode()).digest()


def encrypt_refresh_token(plain: str) -> str:
    nonce = uuid.uuid4().bytes[:12]
    ct = AESGCM(_key()).encrypt(nonce, plain.encode("utf-8"), None)
    return base64.urlsafe_b64encode(nonce + ct).decode("ascii")


def decrypt_refresh_token(enc: str) -> str:
    raw = base64.urlsafe_b64decode(enc.encode("ascii"))
    nonce, ct = raw[:12], raw[12:]
    return AESGCM(_key()).decrypt(nonce, ct, None).decode("utf-8")


def is_drive_configured() -> bool:
    return bool(settings.GOOGLE_CLIENT_ID and settings.GOOGLE_CLIENT_SECRET)


def validate_return_origin(return_to: str) -> str:
    origin = (return_to or "").rstrip("/")
    return origin if origin in ALLOWED_RETURN_ORIGINS else "https://thinkbuddy-web.vercel.app"


_validate_return_to = validate_return_origin


def _sign_state(payload: dict[str, Any]) -> str:
    body = base64.urlsafe_b64encode(json.dumps(payload).encode()).decode()
    sig = hmac.new(_key(), body.encode(), hashlib.sha256).hexdigest()
    return f"{body}.{sig}"


def verify_state(state: str) -> dict[str, Any] | None:
    try:
        body, sig = state.split(".", 1)
        expected = hmac.new(_key(), body.encode(), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, expected):
            return None
        payload: dict[str, Any] = json.loads(base64.urlsafe_b64decode(body.encode()).decode())
        if int(payload.get("exp", 0)) < int(time.time()):
            return None
        return payload
    except Exception:  # noqa: BLE001 - any malformed state is simply invalid
        return None


_verify_state = verify_state


def build_authorization_url(admin_id: uuid.UUID, return_to: str) -> str:
    from urllib.parse import urlencode

    state = _sign_state(
        {
            "admin_id": str(admin_id),
            "return_to": _validate_return_to(return_to),
            "exp": int(time.time()) + STATE_TTL_SECONDS,
            "nonce": uuid.uuid4().hex,
        }
    )
    params = {
        "client_id": settings.GOOGLE_CLIENT_ID,
        "redirect_uri": settings.GOOGLE_DRIVE_REDIRECT_URI,
        "response_type": "code",
        "scope": DRIVE_SCOPE,
        "access_type": "offline",
        "prompt": "consent",
        "include_granted_scopes": "true",
        "state": state,
    }
    return f"{GOOGLE_AUTH_URL}?{urlencode(params)}"


async def _token_request(form: dict[str, str]) -> dict[str, Any]:
    import httpx

    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.post(GOOGLE_TOKEN_URL, data=form)
        if resp.is_error:
            # Surface Google's error code/description for diagnosability.
            # The error body never contains client secrets.
            detail = ""
            try:
                err = resp.json()
                detail = f"{err.get('error', '')}: {err.get('error_description', '')}".strip()
            except Exception:  # noqa: BLE001 - non-JSON error body
                detail = resp.text[:200]
            raise RuntimeError(f"Google token endpoint HTTP {resp.status_code} {detail}".strip())
        result: dict[str, Any] = resp.json()
        return result


async def exchange_code(code: str) -> dict[str, Any]:
    return await _token_request(
        {
            "code": code,
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            "redirect_uri": settings.GOOGLE_DRIVE_REDIRECT_URI,
            "grant_type": "authorization_code",
        }
    )


async def fetch_google_email(access_token: str) -> str | None:
    import httpx

    try:
        async with httpx.AsyncClient(timeout=15.0) as client:
            resp = await client.get(
                GOOGLE_USERINFO_URL,
                headers={"Authorization": f"Bearer {access_token}"},
            )
            resp.raise_for_status()
            email = resp.json().get("email")
            return str(email) if email else None
    except Exception as exc:  # noqa: BLE001 - email is best-effort metadata
        logger.warning("Drive userinfo fetch failed: %s", exc)
        return None


async def get_connection(db: AsyncSession, admin_id: uuid.UUID) -> GoogleDriveConnection | None:
    stmt = select(GoogleDriveConnection).where(GoogleDriveConnection.admin_user_id == admin_id)
    return (await db.execute(stmt)).scalar_one_or_none()


async def save_connection(
    db: AsyncSession,
    admin_id: uuid.UUID,
    google_email: str | None,
    refresh_token: str,
    folder_id: str | None,
) -> GoogleDriveConnection:
    row = await get_connection(db, admin_id)
    encrypted = encrypt_refresh_token(refresh_token)
    if row is None:
        row = GoogleDriveConnection(
            admin_user_id=admin_id,
            google_email=google_email,
            refresh_token_encrypted=encrypted,
            folder_id=folder_id,
        )
        db.add(row)
    else:
        row.google_email = google_email or row.google_email
        row.refresh_token_encrypted = encrypted
        if folder_id:
            row.folder_id = folder_id
    await db.flush()
    return row


async def get_access_token(db: AsyncSession, conn: GoogleDriveConnection) -> str:
    tokens = await _token_request(
        {
            "refresh_token": decrypt_refresh_token(conn.refresh_token_encrypted),
            "client_id": settings.GOOGLE_CLIENT_ID,
            "client_secret": settings.GOOGLE_CLIENT_SECRET,
            "grant_type": "refresh_token",
        }
    )
    access_token = tokens.get("access_token")
    if not access_token:
        raise ValueError("Google Drive token refresh failed.")
    new_refresh = tokens.get("refresh_token")
    if new_refresh:
        conn.refresh_token_encrypted = encrypt_refresh_token(new_refresh)
        await db.flush()
    return str(access_token)


async def ensure_folder(access_token: str, existing_folder_id: str | None) -> str:
    import httpx

    if existing_folder_id:
        return existing_folder_id
    headers = {"Authorization": f"Bearer {access_token}"}
    async with httpx.AsyncClient(timeout=30.0) as client:
        resp = await client.get(
            f"{DRIVE_API}/files",
            headers=headers,
            params={
                "q": (
                    f"name = '{DRIVE_FOLDER_NAME}' and "
                    "mimeType = 'application/vnd.google-apps.folder' and trashed = false"
                ),
                "spaces": "drive",
                "fields": "files(id,name)",
            },
        )
        resp.raise_for_status()
        files = resp.json().get("files", [])
        if files:
            return str(files[0]["id"])
        resp = await client.post(
            f"{DRIVE_API}/files",
            headers=headers,
            json={"name": DRIVE_FOLDER_NAME, "mimeType": "application/vnd.google-apps.folder"},
        )
        resp.raise_for_status()
        return str(resp.json()["id"])


async def upload_json(
    access_token: str, folder_id: str, filename: str, payload: dict[str, Any]
) -> dict[str, Any]:
    import httpx

    boundary = f"thinkbuddy-{uuid.uuid4().hex}"
    metadata = json.dumps({"name": filename, "parents": [folder_id]}).encode()
    media = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
    body = b"\r\n".join(
        [
            f"--{boundary}".encode(),
            b"Content-Type: application/json; charset=UTF-8",
            b"",
            metadata,
            f"--{boundary}".encode(),
            b"Content-Type: application/json",
            b"",
            media,
            f"--{boundary}--".encode(),
            b"",
        ]
    )
    async with httpx.AsyncClient(timeout=60.0) as client:
        resp = await client.post(
            f"{DRIVE_UPLOAD_API}/files?uploadType=multipart&fields=id,name,webViewLink",
            headers={
                "Authorization": f"Bearer {access_token}",
                "Content-Type": f"multipart/related; boundary={boundary}",
            },
            content=body,
        )
        resp.raise_for_status()
        result: dict[str, Any] = resp.json()
        return result


async def export_student_insights(
    db: AsyncSession, admin_id: uuid.UUID, student_id: uuid.UUID
) -> dict[str, Any]:
    """Upload one student's profile + strength/weakness insights to Drive."""
    from core.auth.models import User
    from core.progress.insights import compute_strengths_weaknesses

    conn = await get_connection(db, admin_id)
    if conn is None:
        raise ValueError("Google Drive is not connected. Connect it from the Admin Panel first.")

    stmt = (
        select(User, StudentProfile)
        .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
        .where(User.id == student_id)
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        raise LookupError("Student not found.")

    user, profile = row
    access_token = await get_access_token(db, conn)
    folder_id = await ensure_folder(access_token, conn.folder_id)
    if folder_id != conn.folder_id:
        conn.folder_id = folder_id
        await db.flush()

    insights = await compute_strengths_weaknesses(db, student_id)
    payload = {
        "student_id": str(student_id),
        "display_name": user.display_name,
        "email": user.email,
        "age": user.age,
        "religion": user.religion,
        "school": profile.school if profile else None,
        "class_level": profile.class_level if profile else user.class_level,
        "medium": profile.medium if profile else user.medium,
        "daily_minutes": profile.daily_minutes if profile else None,
        "insights": insights,
        "exported_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()),
        "exported_by_admin_id": str(admin_id),
    }
    filename = f"thinkbuddy-student-{student_id}-insights.json"
    uploaded = await upload_json(access_token, folder_id, filename, payload)
    return {
        "file_id": uploaded.get("id"),
        "name": uploaded.get("name") or filename,
        "web_view_link": uploaded.get("webViewLink"),
        "student_id": str(student_id),
    }
