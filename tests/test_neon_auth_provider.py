"""Neon Auth Gate Tests: JWT verification (signature/iss/aud/exp), RBAC, 401 enforcement."""

from __future__ import annotations

import time
from types import SimpleNamespace
from unittest.mock import patch

import jwt as pyjwt
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from fastapi.testclient import TestClient

import core.auth.provider as provider_module
from core.auth.provider import AuthProviderUser, NeonAuthProvider
from core.auth.router import _resolve_user_role
from core.common.config import settings
from core.main import app

ISSUER = "https://ep-test.neonauth.example.com"
JWKS_URL = "https://jwks.example.com/.well-known/jwks.json"


class _StubJwksClient:
    """JWKS client stub returning one fixed Ed25519 public key."""

    def __init__(self, public_key: Ed25519PrivateKey) -> None:
        self._public_key = public_key.public_key()

    def get_signing_key_from_jwt(self, token: str) -> SimpleNamespace:
        return SimpleNamespace(key=self._public_key)


def _make_keypair() -> tuple[Ed25519PrivateKey, str]:
    private_key = Ed25519PrivateKey.generate()
    pem = private_key.private_bytes(
        serialization.Encoding.PEM,
        serialization.PrivateFormat.PKCS8,
        serialization.NoEncryption(),
    ).decode()
    return private_key, pem


def _claims(**overrides: object) -> dict[str, object]:
    now = int(time.time())
    claims: dict[str, object] = {
        "sub": "neon-user-1",
        "email": "kid@example.com",
        "name": "Test Kid",
        "iat": now - 10,
        "exp": now + 900,
        "iss": ISSUER,
        "aud": ISSUER,
    }
    claims.update(overrides)
    return claims


def _sign(pem: str, claims: dict[str, object]) -> str:
    return pyjwt.encode(claims, pem, algorithm="EdDSA", headers={"kid": "test-key-1"})


@pytest.fixture
def neon_provider() -> tuple[NeonAuthProvider, str]:
    private_key, pem = _make_keypair()
    provider_module._jwks_clients.clear()
    with (
        patch("core.auth.provider.PyJWKClient", lambda url: _StubJwksClient(private_key)),
        patch.object(settings, "NEON_AUTH_BASE_URL", f"{ISSUER}/neondb/auth"),
        patch.object(settings, "NEON_AUTH_JWKS_URL", JWKS_URL),
    ):
        yield NeonAuthProvider(), pem
    provider_module._jwks_clients.clear()


@pytest.mark.asyncio
async def test_neon_provider_rejects_empty_and_forged_tokens(
    neon_provider: tuple[NeonAuthProvider, str],
) -> None:
    provider, _pem = neon_provider
    with pytest.raises(ValueError, match="Missing Neon Auth token"):
        await provider.verify_token("")

    with pytest.raises(ValueError, match="Neon Auth token verification failed"):
        await provider.verify_token("forged.jwt.token")


@pytest.mark.asyncio
async def test_neon_provider_accepts_valid_token(
    neon_provider: tuple[NeonAuthProvider, str],
) -> None:
    provider, pem = neon_provider
    user = await provider.verify_token(_sign(pem, _claims()))
    assert user.uid == "neon-user-1"
    assert user.provider == "neon"
    assert user.email == "kid@example.com"
    assert user.display_name == "Test Kid"
    assert user.auth_time is not None


@pytest.mark.asyncio
async def test_neon_provider_rejects_wrong_issuer_and_audience(
    neon_provider: tuple[NeonAuthProvider, str],
) -> None:
    provider, pem = neon_provider
    with pytest.raises(ValueError, match="Neon Auth token verification failed"):
        await provider.verify_token(_sign(pem, _claims(iss="https://evil.example.com")))

    with pytest.raises(ValueError, match="Neon Auth token verification failed"):
        await provider.verify_token(_sign(pem, _claims(aud="https://evil.example.com")))


@pytest.mark.asyncio
async def test_neon_provider_rejects_expired_token(
    neon_provider: tuple[NeonAuthProvider, str],
) -> None:
    provider, pem = neon_provider
    now = int(time.time())
    with pytest.raises(ValueError, match="Neon Auth token verification failed"):
        await provider.verify_token(_sign(pem, _claims(iat=now - 7200, exp=now - 3600)))


@pytest.mark.asyncio
async def test_neon_provider_tolerates_small_clock_skew(
    neon_provider: tuple[NeonAuthProvider, str],
) -> None:
    """A token issued a few seconds ahead of this host's clock must still verify."""
    provider, pem = neon_provider
    now = int(time.time())
    user = await provider.verify_token(_sign(pem, _claims(iat=now + 30, exp=now + 900)))
    assert user.uid == "neon-user-1"


def test_admin_allowlist_and_role_resolution() -> None:
    with patch.object(settings, "ADMIN_ALLOWLIST_EMAILS", "boss@thinkbuddy.org"):
        admin_user = AuthProviderUser(uid="u1", provider="neon", email="boss@thinkbuddy.org")
        assert _resolve_user_role(admin_user, "student") == "admin"

        student_user = AuthProviderUser(uid="u2", provider="neon", email="kid@example.com")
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
