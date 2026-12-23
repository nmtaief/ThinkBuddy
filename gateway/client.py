"""Internal HTTP client for Gateway-to-Core communication."""

from __future__ import annotations

import logging
from collections.abc import AsyncIterator
from typing import Any

import httpx

from core.common.logging import request_id_ctx
from gateway.config import settings

logger = logging.getLogger(__name__)


class CoreServiceClient:
    """HTTP client communicating with Core backend over internal network with service token."""

    def __init__(
        self,
        base_url: str = settings.CORE_INTERNAL_URL,
        service_token: str = settings.INTERNAL_SERVICE_TOKEN,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.service_token = service_token
        self.transport = transport
        self._client: httpx.AsyncClient | None = None

    def _pooled(self) -> httpx.AsyncClient:
        # One pooled client: a fresh AsyncClient per request paid a new
        # TCP connection to Core on every login/chat under load.
        if self._client is None or self._client.is_closed:
            self._client = httpx.AsyncClient(
                transport=self.transport,
                trust_env=False,
                timeout=httpx.Timeout(60.0, connect=5.0),
                # keepalive_expiry < uvicorn's 5s keep-alive: reusing a socket
                # core already closed surfaced as gateway 500s on submit.
                limits=httpx.Limits(
                    max_connections=64, max_keepalive_connections=32, keepalive_expiry=4.0
                ),
            )
        return self._client

    def _get_headers(self, extra_headers: dict[str, str] | None = None) -> dict[str, str]:
        headers = {}
        if extra_headers:
            headers.update(
                {k: v for k, v in extra_headers.items() if k.lower() != "x-internal-service-token"}
            )
        headers["X-Internal-Service-Token"] = self.service_token
        headers["X-Request-Id"] = request_id_ctx.get() or ""
        return headers

    async def check_core_ready(self) -> tuple[bool, str]:
        """Check if Core backend is alive and responding to health check."""
        try:
            res = await self._pooled().get(f"{self.base_url}/healthz", timeout=3.0)
            if res.status_code == 200:
                return True, "Core service responding"
            return False, f"Core returned HTTP {res.status_code}"
        except Exception as exc:  # noqa: BLE001
            logger.warning("Core readiness probe failed: %s", exc)
            return False, f"Core unreachable: {exc}"

    async def request(
        self,
        method: str,
        path: str,
        params: dict[str, Any] | None = None,
        json_data: Any | None = None,
        headers: dict[str, str] | None = None,
        content: bytes | None = None,
        timeout: float = 60.0,
    ) -> httpx.Response:
        """Forward an internal request to Core."""
        url = f"{self.base_url}/{path.lstrip('/')}"
        merged_headers = self._get_headers(headers)
        return await self._pooled().request(
            method=method,
            url=url,
            params=params,
            json=json_data,
            content=content,
            headers=merged_headers,
            timeout=timeout,
        )

    async def stream_request(
        self,
        method: str,
        path: str,
        params: dict[str, Any] | None = None,
        json_data: Any | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], AsyncIterator[bytes]]:
        """Stream an internal request from Core without buffering tokens."""
        url = f"{self.base_url}/{path.lstrip('/')}"
        merged_headers = self._get_headers(headers)
        client = self._pooled()
        req = client.build_request(
            method=method,
            url=url,
            params=params,
            json=json_data,
            headers=merged_headers,
        )
        resp = await client.send(req, stream=True)

        async def body_stream() -> AsyncIterator[bytes]:
            try:
                async for chunk in resp.aiter_bytes():
                    yield chunk
            finally:
                await resp.aclose()

        return resp.status_code, dict(resp.headers), body_stream()


core_client = CoreServiceClient()
