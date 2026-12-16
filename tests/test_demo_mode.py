"""Tests for env-gated Demo Login endpoint and safety flags."""

from __future__ import annotations

from unittest.mock import patch

from fastapi.testclient import TestClient

from core.common.config import settings
from core.main import app


def test_demo_login_returns_404_when_disabled() -> None:
    client = TestClient(app)
    headers = {"X-Internal-Service-Token": settings.INTERNAL_SERVICE_TOKEN}
    with patch.object(settings, "DEMO_MODE_ENABLED", False):
        res = client.post("/v1/auth/demo", json={"role": "student"}, headers=headers)
        assert res.status_code == 404


def test_demo_login_rejects_admin_role_when_enabled() -> None:
    client = TestClient(app)
    headers = {"X-Internal-Service-Token": settings.INTERNAL_SERVICE_TOKEN}
    with patch.object(settings, "DEMO_MODE_ENABLED", True):
        res = client.post("/v1/auth/demo", json={"role": "admin"}, headers=headers)
        assert res.status_code == 400
