"""Demo login cannot access AI Buddy (paid); real accounts can."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from core.chat.router import assert_buddy_allowed


def test_demo_blocked_login_required():
    with pytest.raises(HTTPException) as exc:
        assert_buddy_allowed(SimpleNamespace(is_demo=True))
    assert exc.value.status_code == 403
    assert exc.value.detail["code"] == "DEMO_BUDDY_LOGIN_REQUIRED"
    assert "Login to use Buddy" in exc.value.detail["message"]
    assert "লগইন" in exc.value.detail["message"]


def test_real_user_allowed():
    assert assert_buddy_allowed(SimpleNamespace(is_demo=False)) is None
