"""Pytest configuration and test fixtures."""

import os

import pytest
from httpx import ASGITransport, AsyncClient

# Set testing environment variables before application imports
os.environ["ENV"] = "local"
os.environ["ENVIRONMENT"] = "local"
os.environ["INTERNAL_SERVICE_TOKEN"] = "test_internal_service_token_12345"

from collections.abc import AsyncGenerator

import gateway.client
from core.auth.provider import AuthProviderUser
from core.common.rate_limit import RateLimiter
from core.main import app as core_app
from gateway.main import app as gateway_app


class _LocalTestAuthProvider:
    """Test-boundary double for the Firebase auth provider (tests only, never in prod).

    Step 1 removed the production ``FakeAuthProvider`` so every real sign-in is
    verified by Firebase Admin SDK (tested directly in ``test_step1_firebase_auth.py``
    via ``FirebaseAuthProvider``). The HTTP-suite tests still sign in with explicit
    ``fake:phone:<number>`` / JSON test tokens, which are unavailable resources in CI
    (no Firebase credentials/emulator), so the provider factory is stubbed here, at
    the boundary. This double accepts *only* those explicit test tokens and rejects
    everything else, mirroring the former local fake provider's semantics exactly
    (uid derivation, ``phone_otp`` provider, JSON ``auth_time`` for stale-reauth tests).
    """

    async def verify_token(self, id_token: str) -> AuthProviderUser:
        import json
        import time

        token = (id_token or "").strip()
        if not token or token == "invalid_token":  # noqa: S105
            msg = "Invalid third-party identity token."
            raise ValueError(msg)

        if token.startswith("{") and token.endswith("}"):
            try:
                data = json.loads(token)
            except json.JSONDecodeError as exc:
                msg = f"Malformed test auth token: {exc}"
                raise ValueError(msg) from exc
            uid = data.get("uid") or f"fake_{data.get('phone') or data.get('email') or 'user'}"
            return AuthProviderUser(
                uid=uid,
                provider=data.get("provider", "fake"),
                phone=data.get("phone"),
                email=data.get("email"),
                display_name=data.get("display_name", "Test User"),
                auth_time=data.get("auth_time", int(time.time())),
            )

        if token.startswith("fake:phone:"):
            phone = token.removeprefix("fake:phone:").strip()
            return AuthProviderUser(
                uid=f"fake_phone_{phone}",
                provider="phone_otp",
                phone=phone,
                display_name=f"User {phone[-4:]}",
                auth_time=int(time.time()),
            )

        if token.startswith("fake:google:"):
            email = token.removeprefix("fake:google:").strip()
            return AuthProviderUser(
                uid=f"fake_google_{email}",
                provider="google",
                email=email,
                display_name=email.split("@")[0].capitalize(),
                auth_time=int(time.time()),
            )

        if token.startswith("fake:"):
            name = token.removeprefix("fake:")
            return AuthProviderUser(
                uid=f"fake_uid_{name}",
                provider="fake",
                display_name=name,
                auth_time=int(time.time()),
            )

        msg = "Unsupported or unrecognized token format."
        raise ValueError(msg)


@pytest.fixture(autouse=True)
async def wire_gateway_and_reset_rate_limits() -> AsyncGenerator[None, None]:
    """Wire gateway internal client directly to in-process core ASGI app and clear rate limits."""
    from core.common.database import engine

    original_transport = gateway.client.core_client.transport
    original_url = gateway.client.core_client.base_url

    core_app.dependency_overrides.clear()
    gateway_app.dependency_overrides.clear()
    gateway.client.core_client.transport = ASGITransport(app=core_app)
    gateway.client.core_client.base_url = "http://testserver"
    await RateLimiter.reset()
    # Drop any pooled connections left bound to a previous test's event loop
    # (asyncpg connections cannot cross loops; teardown dispose runs on the
    # fixture loop, so also clear at setup on this test's loop).
    await engine.dispose()

    # Fake the Firebase boundary only: every HTTP sign-in in this suite uses
    # explicit fake:/JSON test tokens. Patch the factory where it is looked up:
    # ``core.auth.provider`` (local import in /auth/reauthenticate and
    # get_google_auth_provider) and ``core.auth.router`` (top-level imports used
    # by /auth/exchange and /auth/google). Production code is untouched.
    import core.auth.provider as auth_provider_module
    import core.auth.router as auth_router_module

    def _test_auth_provider() -> _LocalTestAuthProvider:
        return _LocalTestAuthProvider()

    _orig_provider_factory = auth_provider_module.get_auth_provider
    _orig_router_factory = auth_router_module.get_auth_provider
    _orig_router_google_factory = auth_router_module.get_google_auth_provider
    auth_provider_module.get_auth_provider = _test_auth_provider  # type: ignore[assignment]
    auth_router_module.get_auth_provider = _test_auth_provider  # type: ignore[assignment]
    auth_router_module.get_google_auth_provider = _test_auth_provider  # type: ignore[assignment]

    yield

    auth_provider_module.get_auth_provider = _orig_provider_factory
    auth_router_module.get_auth_provider = _orig_router_factory
    auth_router_module.get_google_auth_provider = _orig_router_google_factory

    core_app.dependency_overrides.clear()
    gateway_app.dependency_overrides.clear()
    gateway.client.core_client.transport = original_transport
    gateway.client.core_client.base_url = original_url
    await RateLimiter.reset()
    await engine.dispose()
    from core.common.redis import close_redis
    await close_redis()


@pytest.fixture
def anyio_backend() -> str:
    return "asyncio"


@pytest.fixture
async def core_client() -> AsyncGenerator[AsyncClient, None]:
    """Async test client for ThinkBuddy Core."""
    transport = ASGITransport(app=core_app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client


@pytest.fixture
async def gateway_client() -> AsyncGenerator[AsyncClient, None]:
    """Async test client for ThinkBuddy Gateway."""
    transport = ASGITransport(app=gateway_app)
    async with AsyncClient(transport=transport, base_url="http://testserver") as client:
        yield client
