"""Step 1 Gate Tests: Firebase Auth verification, RBAC isolation, and 401/403 enforcement."""

from __future__ import annotations

from unittest.mock import patch

import pytest
from fastapi.testclient import TestClient

from core.auth.provider import AuthProviderUser, FirebaseAuthProvider
from core.auth.router import _resolve_user_role
from core.common.config import settings
from core.main import app


@pytest.mark.asyncio
async def test_firebase_provider_rejects_empty_and_forged_tokens() -> None:
    provider = FirebaseAuthProvider(check_revoked=False)
    with pytest.raises(ValueError, match="Missing Firebase ID token"):
        await provider.verify_token("")

    with pytest.raises(ValueError, match="Firebase ID token verification failed"):
        await provider.verify_token("forged.jwt.token")


@pytest.mark.asyncio
async def test_firebase_provider_rejects_wrong_audience() -> None:
    provider = FirebaseAuthProvider(check_revoked=False)
    wrong_aud_claims = {
        "uid": "fb_uid_123",
        "aud": "wrong-project-id",
        "iss": f"https://securetoken.google.com/{settings.FIREBASE_PROJECT_ID}",
        "firebase": {"sign_in_provider": "google.com"},
    }
    with (
        patch("core.auth.provider._get_firebase_app", return_value=object()),
        patch("firebase_admin.auth.verify_id_token", return_value=wrong_aud_claims),
        pytest.raises(ValueError, match="Invalid token audience"),
    ):
        await provider.verify_token("valid.looking.token")


@pytest.mark.asyncio
async def test_firebase_provider_rejects_expired_token() -> None:
    import firebase_admin.auth as fb_auth

    provider = FirebaseAuthProvider(check_revoked=False)
    with (
        patch("core.auth.provider._get_firebase_app", return_value=object()),
        patch(
            "firebase_admin.auth.verify_id_token",
            side_effect=fb_auth.ExpiredIdTokenError("Token expired", cause=None),
        ),
        pytest.raises(ValueError, match="Firebase ID token verification failed"),
    ):
        await provider.verify_token("expired.jwt.token")


def test_admin_allowlist_and_role_resolution() -> None:
    with patch.object(settings, "ADMIN_ALLOWLIST_EMAILS", "boss@thinkbuddy.org"):
        admin_user = AuthProviderUser(uid="u1", provider="google.com", email="boss@thinkbuddy.org")
        assert _resolve_user_role(admin_user, "student") == "admin"

        student_user = AuthProviderUser(uid="u2", provider="google.com", email="kid@example.com")
        assert _resolve_user_role(student_user, "student") == "student"


def test_unauthenticated_requests_return_401() -> None:
    client = TestClient(app)
    res_me = client.get("/v1/auth/me")
    assert res_me.status_code == 401

    res_onb = client.post(
        "/v1/auth/onboarding",
        json={"class_level": 8, "medium": "bn", "exam_type": "school"},
    )
    assert res_onb.status_code == 401

    res_admin = client.get("/v1/admin/overview")
    assert res_admin.status_code in (401, 403, 404)
