"""Admin Buddy controls + exploit guard.

Controls persist in AITutorConfig.system_prompt as a JSON envelope
{"prompt": ..., "controls": {...}} -- no migration, existing plain
text prompts parse as prompt with default controls.
Defaults (user 2026-12-25): ৳5/user/month rate limit ON, exploit
guard ON, login reminder ON, Buddy ON.
"""

from __future__ import annotations

import json
import re
import time
from typing import Any

DEFAULT_CONTROLS: dict[str, Any] = {
    "buddy_enabled": True,
    "rate_limit_enabled": False,  # off for now (2026-12-25); admin can re-enable instantly at ৳5
    "monthly_limit_bdt": 5.0,
    "demo_limit_bdt": 15.0,
    "exploit_guard_enabled": True,
    "login_reminder_enabled": True,
    "max_messages_per_minute": 20,
}


def parse_controls(raw: str | None) -> tuple[str | None, dict[str, Any]]:
    controls = dict(DEFAULT_CONTROLS)
    if not raw:
        return None, controls
    try:
        data = json.loads(raw)
    except Exception:
        return raw, controls
    if isinstance(data, dict) and "controls" in data:
        saved = data.get("controls") or {}
        for k in controls:
            if k in saved:
                controls[k] = saved[k]
        return data.get("prompt"), controls
    return raw, controls


def pack_controls(prompt: str | None, controls: dict[str, Any]) -> str:
    merged = dict(DEFAULT_CONTROLS)
    merged.update({k: v for k, v in (controls or {}).items() if k in merged})
    return json.dumps({"prompt": prompt, "controls": merged}, ensure_ascii=False)


_CONTROLS_CACHE: dict[str, Any] = {"at": 0.0, "value": None}


async def load_controls(db: Any) -> dict[str, Any]:
    # 10s in-process cache: this ran a Neon query on every chat
    # session/message (seconds of RTT from Railway EU). Admin toggles
    # still take effect within 10s.
    now = time.monotonic()
    if _CONTROLS_CACHE["value"] is not None and now - _CONTROLS_CACHE["at"] < 10:
        return dict(_CONTROLS_CACHE["value"])
    try:
        from sqlalchemy import select

        from core.admin.models import AITutorConfig

        row = (
            await db.execute(
                select(AITutorConfig.system_prompt, AITutorConfig.is_enabled)
                .order_by(AITutorConfig.created_at.asc())
                .limit(1)
            )
        ).first()
        if row is None:
            controls = dict(DEFAULT_CONTROLS)
        else:
            _prompt, controls = parse_controls(row[0])
            if row[1] is False:
                controls["buddy_enabled"] = False
        _CONTROLS_CACHE.update(at=now, value=dict(controls))
        return controls
    except Exception:
        try:
            await db.rollback()
        except Exception as _exc:
            __import__("logging").getLogger(__name__).debug("suppressed: %s", _exc)
        return dict(DEFAULT_CONTROLS)


_EXPLOIT_RE = re.compile(
    r"(ignore (all )?(previous|prior|above) instructions|"
    r"disregard (the )?(system|previous)|system prompt|developer (mode|message)|"
    r"reveal (your )?(prompt|instructions|api[_ ]?key|secret)|"
    r"jailbreak|do anything now|dan mode|repeat (the )?(text|words) above|"
    r"what (is|are) your (instructions|system)|api[_ ]?key|"
    r"সিস্টেম প্রম্পট|আগের নির্দেশ (ভুলে|বাদ)|নির্দেশনা দেখাও)",
    re.I,
)


def exploit_reason(content: str) -> str | None:
    text = str(content or "")
    if _EXPLOIT_RE.search(text):
        return "prompt_injection"
    if len(text) > 8000:
        return "oversized"
    # Token farming: same word/phrase repeated to burn output tokens.
    words = text.split()
    if len(words) > 120 and len({w.lower() for w in words}) / len(words) < 0.25:
        return "repetition_farming"
    if re.search(
        r"\b(write|generate|repeat)\b.{0,40}\b(10000|100000|5000)\s*(words|times|lines)\b",
        text,
        re.I,
    ):
        return "output_farming"
    return None


def guard_message(language: str | None) -> str:
    if (language or "").lower().startswith("en"):
        return (
            "I can't help with that request. I'm your study teacher — "
            "ask me a chapter, concept or exercise question and I'll "
            "explain it step by step."
        )
    return (
        "এই অনুরোধে আমি সাহায্য করতে পারব না। আমি তোমার পড়ার শিক্ষক — "
        "কোনো অধ্যায়, ধারণা বা অনুশীলনীর প্রশ্ন করো, ধাপে ধাপে বুঝিয়ে দিচ্ছি।"
    )
