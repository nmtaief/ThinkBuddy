"""Authentication provider interface backed by Firebase Admin SDK.

Verifies Firebase ID tokens (signature, issuer, audience, expiry, revocation)
and syncs role custom claims. No mock or fake auth providers are permitted.
"""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from typing import Any, Protocol, runtime_checkable

from core.common.config import settings


@dataclass(frozen=True)
class AuthProviderUser:
    """Standardized identity payload returned after verifying Firebase ID token."""

    uid: str
    provider: str  # "google.com", "phone_otp", "firebase"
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


def _has_firebase_credentials() -> bool:
    """True when a real service account / ADC is configured for revocation checks."""
    raw_creds = (settings.FIREBASE_CREDENTIALS_JSON or "").strip()
    if raw_creds.startswith("{") or (raw_creds and os.path.exists(raw_creds)):
        return True
    env_creds = os.environ.get("GOOGLE_APPLICATION_CREDENTIALS", "").strip()
    if env_creds and os.path.exists(env_creds):
        return True
    candidates = [
        os.path.expanduser("~/.config/gcloud/application_default_credentials.json"),
        os.path.join(
            os.environ.get("APPDATA", ""), "gcloud", "application_default_credentials.json"
        )
        if os.environ.get("APPDATA")
        else "",
    ]
    return any(p and os.path.exists(p) for p in candidates)


def _get_firebase_app() -> Any:
    """Initialize and return the singleton Firebase Admin App."""
    import firebase_admin
    from firebase_admin import credentials

    if settings.FIREBASE_AUTH_EMULATOR_HOST and not os.environ.get("FIREBASE_AUTH_EMULATOR_HOST"):
        os.environ["FIREBASE_AUTH_EMULATOR_HOST"] = settings.FIREBASE_AUTH_EMULATOR_HOST

    try:
        return firebase_admin.get_app()
    except ValueError:
        pass

    cred: Any = None
    raw_creds = (settings.FIREBASE_CREDENTIALS_JSON or "").strip()
    if raw_creds:
        if raw_creds.startswith("{"):
            cred = credentials.Certificate(json.loads(raw_creds))
        elif os.path.exists(raw_creds):
            cred = credentials.Certificate(raw_creds)

    if cred is None:
        # No service account configured: verify ID tokens against Google's public
        # certs with anonymous credentials. Signature/issuer/audience/expiry are
        # still enforced; only revocation checks (which need a real credential,
        # see _has_firebase_credentials) are skipped.
        from google.auth.credentials import AnonymousCredentials

        cred = AnonymousCredentials()

    options = {"projectId": settings.FIREBASE_PROJECT_ID} if settings.FIREBASE_PROJECT_ID else {}
    return firebase_admin.initialize_app(credential=cred, options=options)


class FirebaseAuthProvider:
    """Production identity verification via Google Firebase Auth.

    Cryptographic Verification Guarantees:
    1. Signature: Validated against Google's live public RSA/ECDSA key certs from Google JWKS.
    2. Issuer: Must strictly match 'https://securetoken.google.com/<FIREBASE_PROJECT_ID>'.
    3. Audience: Must strictly match the configured Firebase Project ID.
    4. Expiry: Token expiration ('exp') is verified with clock skew checks; future 'iat' rejected.
    5. Revocation: Optionally checks token revocation status against Firebase Auth backend.
    """

    def __init__(self, check_revoked: bool = True) -> None:
        self.check_revoked = check_revoked

    async def verify_token(self, id_token: str) -> AuthProviderUser:
        token = (id_token or "").strip()
        if not token:
            msg = "Missing Firebase ID token."
            raise ValueError(msg)

        try:
            import firebase_admin.auth as fb_auth

            app = _get_firebase_app()
            # clock_skew_seconds tolerates small clock differences between this
            # host and Google's signing servers (fresh tokens otherwise fail
            # with "Token used too early" when iat is seconds ahead of local time).
            decoded = fb_auth.verify_id_token(
                token,
                app=app,
                check_revoked=self.check_revoked,
                clock_skew_seconds=60,
            )

            expected_project = settings.FIREBASE_PROJECT_ID
            if expected_project:
                aud = decoded.get("aud")
                iss = decoded.get("iss")
                expected_iss = f"https://securetoken.google.com/{expected_project}"
                if aud != expected_project:
                    msg = f"Invalid token audience: {aud}"
                    raise ValueError(msg)
                if iss != expected_iss:
                    msg = f"Invalid token issuer: {iss}"
                    raise ValueError(msg)

            firebase_id = decoded.get("firebase", {})
            sign_in_provider = firebase_id.get("sign_in_provider", "firebase")
            provider = "phone_otp" if sign_in_provider == "phone" else sign_in_provider

            return AuthProviderUser(
                uid=decoded["uid"],
                provider=provider,
                phone=decoded.get("phone_number"),
                email=decoded.get("email"),
                display_name=decoded.get("name"),
                auth_time=decoded.get("auth_time"),
                custom_role=decoded.get("role"),
            )
        except ValueError:
            raise
        except Exception as exc:
            msg = f"Firebase ID token verification failed: {exc}"
            raise ValueError(msg) from exc


def set_firebase_custom_claims(uid: str, claims: dict[str, Any]) -> None:
    """Best-effort sync of role/custom claims to Firebase Auth."""
    try:
        import firebase_admin.auth as fb_auth

        app = _get_firebase_app()
        fb_auth.set_custom_user_claims(uid, claims, app=app)
    except Exception:  # noqa: S110
        # Non-blocking when running offline or without service account write permissions
        pass


_firebase_provider: FirebaseAuthProvider | None = None


def get_google_auth_provider() -> FirebaseAuthProvider:
    """Factory returning Firebase Auth provider singleton for Google sign-in."""
    return get_auth_provider()


def get_auth_provider() -> FirebaseAuthProvider:
    """Factory returning FirebaseAuthProvider singleton.

    Revocation checks require real credentials; without them the provider still
    verifies signature/issuer/audience/expiry via Google's public certs.
    """
    global _firebase_provider
    if _firebase_provider is None:
        _firebase_provider = FirebaseAuthProvider(check_revoked=_has_firebase_credentials())
    return _firebase_provider
