"""Authentication provider interface backed by Neon Auth (Managed Better Auth).

Verifies Neon Auth JWTs (EdDSA signature via the branch JWKS, issuer/audience
both equal to the origin of NEON_AUTH_BASE_URL, expiry) and maps claims to the
app's standardized identity. Tokens expire after 15 minutes.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Any, Protocol, runtime_checkable
from urllib.parse import urlparse

import jwt
from jwt import PyJWKClient

from core.common.config import settings


@dataclass(frozen=True)
class AuthProviderUser:
    """Standardized identity payload returned after verifying a Neon Auth JWT."""

    uid: str
    provider: str  # "neon"
    phone: str | None = None
    email: str | None = None
    display_name: str | None = None
    auth_time: int | None = None
    custom_role: str | None = None


@runtime_checkable
class AuthProvider(Protocol):
    """Protocol for external identity verification."""

    async def verify_token(self, id_token: str) -> AuthProviderUser:
        """Verify provider credential/token and return normalized identity."""
        ...


_jwks_clients: dict[str, PyJWKClient] = {}


def _get_jwks_client(jwks_url: str) -> PyJWKClient:
    """Return a cached JWKS client for the given endpoint."""
    client = _jwks_clients.get(jwks_url)
    if client is None:
        client = PyJWKClient(jwks_url)
        _jwks_clients[jwks_url] = client
    return client


def _auth_origin() -> str:
    """Issuer/audience for Neon Auth tokens: the origin of NEON_AUTH_BASE_URL."""
    base = (settings.NEON_AUTH_BASE_URL or "").strip()
    if base:
        parsed = urlparse(base)
        return f"{parsed.scheme}://{parsed.netloc}"
    jwks_url = (settings.NEON_AUTH_JWKS_URL or "").strip()
    if jwks_url:
        parsed = urlparse(jwks_url)
        return f"{parsed.scheme}://{parsed.netloc}"
    return ""


class NeonAuthProvider:
    """Identity verification via Neon Auth JWTs.

    Cryptographic guarantees: EdDSA signature validated against the branch
    JWKS, issuer and audience strictly equal to the Neon Auth origin, expiry
    enforced (with a small clock-skew leeway for host clock drift).
    """

    def __init__(self, jwks_url: str | None = None, clock_skew_seconds: int = 60) -> None:
        self._jwks_url = jwks_url
        self.clock_skew_seconds = clock_skew_seconds

    async def verify_token(self, id_token: str) -> AuthProviderUser:
        token = (id_token or "").strip()
        if not token:
            msg = "Missing Neon Auth token."
            raise ValueError(msg)

        jwks_url = self._jwks_url or (settings.NEON_AUTH_JWKS_URL or "").strip()
        if not jwks_url and settings.NEON_AUTH_BASE_URL:
            jwks_url = f"{settings.NEON_AUTH_BASE_URL.rstrip('/')}/.well-known/jwks.json"
        origin = _auth_origin()
        if not jwks_url or not origin:
            msg = "Neon Auth token verification failed: NEON_AUTH_BASE_URL/JWKS not configured."
            raise ValueError(msg)

        try:
            signing_key = _get_jwks_client(jwks_url).get_signing_key_from_jwt(token)
            decoded = jwt.decode(
                token,
                key=signing_key.key,
                algorithms=["EdDSA"],
                issuer=origin,
                audience=origin,
                leeway=self.clock_skew_seconds,
                options={"require": ["exp", "iat", "iss", "aud", "sub"]},
            )
        except jwt.PyJWTError as exc:
            msg = f"Neon Auth token verification failed: {exc}"
            raise ValueError(msg) from exc
        except Exception as exc:
            msg = f"Neon Auth token verification failed: {exc}"
            raise ValueError(msg) from exc

        sub = decoded.get("sub")
        if not sub:
            msg = "Neon Auth token verification failed: missing sub claim."
            raise ValueError(msg)

        return AuthProviderUser(
            uid=str(sub),
            provider="neon",
            phone=decoded.get("phone_number"),
            email=decoded.get("email"),
            display_name=decoded.get("name"),
            auth_time=decoded.get("iat"),
        )


def sync_provider_claims(uid: str, claims: dict[str, Any]) -> None:
    """No-op: Managed Neon Auth has no custom-claim sync; roles resolve DB-side."""


_neon_provider: NeonAuthProvider | None = None


def get_google_auth_provider() -> NeonAuthProvider:
    """Factory kept for the /auth/google endpoint, now backed by Neon Auth."""
    return get_auth_provider()


def get_auth_provider() -> NeonAuthProvider:
    """Factory returning NeonAuthProvider singleton."""
    global _neon_provider
    if _neon_provider is None:
        _neon_provider = NeonAuthProvider()
    return _neon_provider
