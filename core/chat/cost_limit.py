"""Per-user monthly paid-AI cost cap: ৳5/user/month (admin toggle).

Rates match existing admin analytics: input $0.15/1M, output
$0.60/1M, ৳122/$. Cached/free answers never count. The shared
judges demo account gets a higher abuse cap so a demo cannot be
blocked mid-presentation by earlier judges.
"""

from __future__ import annotations

import logging
import math
import os
import uuid
from datetime import date, datetime
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

DHAKA = ZoneInfo("Asia/Dhaka")
RATE_IN_USD_PER_1M = 0.15
RATE_OUT_USD_PER_1M = 0.60
BDT_PER_USD = 122.0


DEFAULT_LIMIT_BDT = 5.0
DEFAULT_DEMO_LIMIT_BDT = 15.0


def _parse_limit(env_name: str, default: float) -> float:
    """Malformed env must never crash the check or fail it open: a bad
    value (empty, text, <=0, inf/nan) falls back to the safe default
    cap and enforcement continues."""
    raw = os.getenv(env_name)
    if raw is None or not raw.strip():
        return default
    try:
        value = float(raw.strip())
    except ValueError:
        logging.getLogger(__name__).warning(
            "Ignoring malformed %s=%r; using default limit %s BDT", env_name, raw, default
        )
        return default
    if not math.isfinite(value) or value <= 0:
        logging.getLogger(__name__).warning(
            "Ignoring non-positive %s=%r; using default limit %s BDT", env_name, raw, default
        )
        return default
    return value


def limit_bdt(is_demo: bool = False) -> float:
    if is_demo:
        return _parse_limit("AI_COST_LIMIT_DEMO_BDT_MONTH", DEFAULT_DEMO_LIMIT_BDT)
    return _parse_limit("AI_COST_LIMIT_BDT_MONTH", DEFAULT_LIMIT_BDT)


def cost_bdt(tokens_in: int, tokens_out: int) -> float:
    usd = (
        max(0, tokens_in) * RATE_IN_USD_PER_1M + max(0, tokens_out) * RATE_OUT_USD_PER_1M
    ) / 1_000_000.0
    return usd * BDT_PER_USD


def cost_micro_bdt(tokens_in: int, tokens_out: int) -> int:
    return int(round(cost_bdt(tokens_in, tokens_out) * 1_000_000))


def dhaka_today() -> date:
    return datetime.now(DHAKA).date()


def month_bounds(today: date | None = None) -> tuple[date, date]:
    today = today or dhaka_today()
    start = today.replace(day=1)
    end = (
        start.replace(year=start.year + 1, month=1)
        if start.month == 12
        else start.replace(month=start.month + 1)
    )
    return start, end


def _format_limit_en(amount: float) -> str:
    if amount < 1:
        return f"{round(amount * 100)} paisa"
    return f"\u09f3{amount:g}"


def _format_limit_bn(amount: float) -> str:
    digits = str.maketrans("0123456789.", "০১২৩৪৫৬৭৮৯.")
    if amount < 1:
        return f"{round(amount * 100)} পয়সা".translate(digits)
    return f"{amount:g} টাকা".translate(digits)


def limit_message(language: str | None, limit: float | None = None, is_demo: bool = False) -> str:
    # Message must state the cap actually enforced (env/demo), not a
    # hardcoded amount that goes stale when the limit is configured.
    amount = (
        limit if (limit is not None and math.isfinite(limit) and limit > 0) else limit_bdt(is_demo)
    )
    if (language or "").lower().startswith("en"):
        return (
            f"You've reached this month's free AI limit ({_format_limit_en(amount)}). "
            "Cached answers, notes, quiz and revision still work free. "
            "The AI limit resets next month."
        )
    return (
        f"এই মাসের ফ্রি AI সীমা ({_format_limit_bn(amount)}) শেষ হয়ে গেছে। "
        "ক্যাশ করা উত্তর, নোট, কুইজ আর রিভিশন ফ্রিতেই চলবে। "
        "পরের মাসে AI সীমা আবার চালু হবে।"
    )


async def check_cost_limit(db: AsyncSession, student_id: uuid.UUID) -> dict:
    """Fail-open on DB error (chat must not 503), else enforce cap."""
    try:
        from core.auth.models import User
        from core.chat.models import UsageCounter

        is_demo = bool(
            (
                await db.execute(select(User.is_demo).where(User.id == student_id))
            ).scalar_one_or_none()
        )
        start, end = month_bounds()
        micro = int(
            (
                await db.execute(
                    select(func.coalesce(func.sum(UsageCounter.cost_bdt_micro), 0)).where(
                        UsageCounter.student_id == student_id,
                        UsageCounter.date >= start,
                        UsageCounter.date < end,
                    )
                )
            ).scalar_one()
        )
        used = micro / 1_000_000.0
        from core.chat.buddy_controls import load_controls

        controls = await load_controls(db)
        limit = float(
            controls.get("demo_limit_bdt" if is_demo else "monthly_limit_bdt") or limit_bdt(is_demo)
        )
        return {
            "allowed": (not controls.get("rate_limit_enabled", True)) or used < limit,
            "used_bdt": round(used, 6),
            "limit_bdt": limit,
            "is_demo": is_demo,
            "period": "month",
            "resets": end.isoformat(),
        }
    except Exception:  # noqa: BLE001
        try:
            await db.rollback()
        except Exception as _exc:  # noqa: BLE001
            logging.getLogger(__name__).debug("suppressed: %s", _exc)
        return {
            "allowed": True,
            "used_bdt": 0.0,
            "limit_bdt": limit_bdt(False),
            "is_demo": False,
            "period": "month",
            "resets": month_bounds()[1].isoformat(),
        }
