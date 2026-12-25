"""Batch B audit regression guards (#27/#28/#34/#35/#37/#39).

Source-level guards for frontend behaviour that has no JS test harness
in CI; each asserts the exact mechanism the audit item needed.
"""

from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def _read(rel: str) -> str:
    return (ROOT / rel).read_text(encoding="utf-8")


def test_27_refresh_back_keep_place():
    page = _read("web/src/app/page.tsx")
    assert "pushState" in page and "popstate" in page
    assert 'searchParams.set("tab", currentTab)' in page


def test_28_boot_and_quiz_start_not_sequential_or_oversized():
    page = _read("web/src/app/page.tsx")
    assert "Promise.all" in page and "loopPromise" in page
    builder = _read("core/quiz/builder.py")
    assert "_need * 3" in builder
    assert ".limit(300)" not in builder


def test_34_dark_login_labels_readable():
    form = _read("web/src/components/auth/EmailPasswordAuthForm.tsx")
    # Login card is white in both themes; dark: label/input colours
    # were pale-on-white.
    assert "dark:text" not in form and "dark:bg" not in form and "dark:border" not in form
    assert 'htmlFor="tb-auth-email"' in form
    assert 'id="tb-auth-password"' in form


def test_35_landing_ict_minutes_match_demo():
    # Khanmigo-structure landing (2026-12-25) removed the tonight list
    # entirely, so no stale per-subject minutes can mismatch the demo.
    auth = _read("web/src/components/auth/AuthView.tsx")
    assert "Study · 15 min" not in auth
    assert "Study smarter tonight." in auth
    assert "Basic" in auth and "Pro" in auth and "Plus" in auth


def test_37_ssc_series_gated_to_class_9_10():
    plan = _read("web/src/components/student/PlanTimelineView.tsx")
    assert "storedClassLevel() === 9" in plan
    assert "storedClassLevel() === 10" in plan


def test_39_quiz_and_login_accessibility():
    quiz = _read("web/src/components/student/PracticeQuizRunner.tsx")
    assert 'role="radiogroup"' in quiz
    assert "aria-checked={isSelected}" in quiz
    assert 'aria-live="polite"' in quiz
    form = _read("web/src/components/auth/EmailPasswordAuthForm.tsx")
    assert 'role="alert"' in form and "aria-pressed" in form
