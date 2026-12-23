"""Pytest configuration and test fixtures."""

import json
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


class _FakeAuthProvider:
    """Test-only identity provider: production always uses Firebase.

    Tests exchange ``fake:phone:<number>`` / ``fake:uid:<uid>`` tokens;
    injecting this double here keeps that backdoor out of production code.
    """

    async def verify_token(self, id_token: str) -> AuthProviderUser:
        token = (id_token or "").strip()
        if token.startswith("{"):
            data = json.loads(token)
            phone = data.get("phone")
            return AuthProviderUser(
                uid=data.get("uid") or f"fake-phone-{phone}",
                provider="phone_otp" if phone else "firebase",
                phone=phone,
                email=data.get("email"),
                auth_time=data.get("auth_time"),
            )
        if token.startswith("fake:phone:"):
            phone = token.removeprefix("fake:phone:")
            auth_time = None
            head, sep, tail = phone.rpartition(":")
            if sep and tail.isdigit() and len(tail) >= 9:
                phone, auth_time = head, int(tail)
            return AuthProviderUser(
                uid=f"fake-phone-{phone}",
                provider="phone_otp",
                phone=phone,
                auth_time=auth_time,
            )
        if token.startswith("fake:uid:"):
            return AuthProviderUser(uid=token.removeprefix("fake:uid:"), provider="firebase")
        raise ValueError("Invalid test token.")
from core.main import app as core_app
from gateway.main import app as gateway_app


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
    import core.auth.provider as _provider
    import core.auth.router as _auth_router

    _provider._firebase_provider = _FakeAuthProvider()  # type: ignore[assignment]
    _auth_router.set_firebase_custom_claims = lambda uid, claims: None  # type: ignore[assignment]
    # CI has no LLM keys: never call a real provider from tests.
    import core.chat.llm as _llm
    from tests.mock_llm import MockLLMGateway

    async def _mock_gateway(db=None):  # type: ignore[no-untyped-def]
        return MockLLMGateway()

    _llm.get_active_llm_gateway = _mock_gateway  # type: ignore[assignment]
    await RateLimiter.reset()
    from core.chat.answer_cache import purge as _purge_answer_cache

    await _purge_answer_cache()

    yield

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
