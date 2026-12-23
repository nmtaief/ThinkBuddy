"""Regression: registered data vanishing / unregistered sign-in.

Live repro 2026-12-23: profile PATCH 404'd at gateway (no route),
login rebuilt name from email prefix, onboarding/setup never set
user.class_level/onboarding_completed, proxy faked onboarding success,
and nested gateway error crashed the form into "Could not connect".
"""
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def test_unregistered_login_is_user_not_found_no_autocreate():
    src = _read("core/auth/email_router.py")
    assert '"code": "USER_NOT_FOUND"' in src
    login = src.split("async def login_with_email")[1].split("@router.post")[0]
    assert "db.add" not in login  # login never creates an account


def test_login_response_carries_saved_name_and_class():
    src = _read("core/auth/email_router.py")
    assert '"display_name": user.display_name' in src
    assert '"class_level": user.class_level' in src
    bff = _read("web/src/app/api/auth/login/route.ts")
    assert "data.display_name" in bff
    assert "data?.error?.message" in bff  # nested gateway error unwrapped


def test_gateway_forwards_profile_patch():
    src = _read("gateway/router.py")
    assert '@router.patch("/students/{student_id}/profile"' in src


def test_setup_and_onboarding_persist_user_class():
    loop = _read("core/planner/study_loop_router.py")
    assert "current_user.class_level = payload.class_level" in loop
    assert "current_user.onboarding_completed = True" in loop
    planner = _read("core/planner/router.py")
    assert "student_user.class_level = payload.class_level" in planner
    assert "student_user.onboarding_completed = True" in planner


def test_proxy_never_fakes_onboarding_success():
    src = _read("web/src/app/api/proxy/[...path]/route.ts")
    assert "Onboarding profile saved" not in src
