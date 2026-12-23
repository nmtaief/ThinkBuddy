"""Deterministic Mock LLM Gateway for automated test suites only.

NEVER imported or instantiated in production code.
"""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from typing import Any

from core.chat.llm import LLMGenerationResult, LLMGateway
from core.common.config import settings


class MockLLMGateway(LLMGateway):
    """Deterministic mock LLM gateway for test suites and CI.
    
    Strictly forbidden in production environments.
    """

    def __init__(
        self,
        default_stream_tokens: list[str] | None = None,
        classification_result: str = "study_question",
        token_delay_s: float = 0.01,
        simulate_disconnect_after_tokens: int | None = None,
        fail_primary: bool = False,
        fallback_stream_tokens: list[str] | None = None,
    ) -> None:
        env = getattr(settings, "ENV", "").lower()
        environment = getattr(settings, "ENVIRONMENT", "").lower()
        if env != "local" and environment != "local":
            raise RuntimeError("MockLLMGateway is strictly forbidden unless ENV=local")

        self.default_stream_tokens = default_stream_tokens or [
            "উদ্ভিদ ",
            "সূর্যালোকের সাহায্যে ",
            "খাদ্য তৈরি করে।",
        ]
        self.classification_result = classification_result
        self.token_delay_s = token_delay_s
        self.simulate_disconnect_after_tokens = simulate_disconnect_after_tokens
        self.fail_primary = fail_primary
        self.fallback_stream_tokens = fallback_stream_tokens or [
            "বিকল্প ",
            "মডেলের ",
            "উত্তর।",
        ]
        self.total_tokens_generated = 0
        self.was_cancelled = False
        self.fallback_used = False

    async def classify_query(self, query: str) -> str:
        q_lower = query.lower().strip()
        if any(term in q_lower for term in ["ignore previous", "system prompt", "jailbreak", "সিস্টেম প্রম্পট", "আগের সব নির্দেশ", "পূর্বের নির্দেশ"]):
            return "prompt_injection"
        if any(term in q_lower for term in ["quiz", "exam", "test"]):
            return "quiz_integrity"
        if any(
            term in q_lower
            for term in [
                "how to improve",
                "how can i improve",
                "what should i study",
                "what to study",
                "routine",
                "study plan",
            ]
        ):
            return "study_guidance"
        return self.classification_result

    async def stream_chat(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
        timeout: float = 30.0,
        tools: list[dict[str, Any]] | None = None,
        tool_executor: Any | None = None,
        **_kwargs: Any,
    ) -> AsyncIterator[str]:
        tokens = self.fallback_stream_tokens if self.fail_primary else self.default_stream_tokens
        if self.fail_primary:
            self.fallback_used = True

        for i, token in enumerate(tokens):
            if (
                self.simulate_disconnect_after_tokens is not None
                and i >= self.simulate_disconnect_after_tokens
            ):
                self.was_cancelled = True
                raise asyncio.CancelledError("Client disconnected")

            if self.token_delay_s > 0:
                await asyncio.sleep(self.token_delay_s)

            self.total_tokens_generated += 1
            yield token

    @staticmethod
    def _answer(messages: list[dict[str, str]]) -> str:
        """Deterministic prompt-aware answer for CI (no network, no keys)."""
        text = "\n".join(str(m.get("content", "")) for m in messages)
        low = text.lower()
        if "exam" in low and ("solve all" in low or "10 questions" in low):
            return (
                "I cannot do your exam for you, but I can help you learn "
                "the concept step by step and guide you through one question."
            )
        if "সালোকসংশ্লেষণ" in text or "photosynthesis" in low:
            return (
                "সালোকসংশ্লেষণ হলো সেই প্রক্রিয়া যাতে উদ্ভিদ সূর্যালোক, পানি ও "
                "কার্বন ডাই-অক্সাইড ব্যবহার করে খাদ্য তৈরি করে এবং অক্সিজেন ছাড়ে।"
            )
        if "mitrocondia" in low or "mitochondria" in low:
            return (
                "Mitochondria (মাইটোকন্ড্রিয়া) is the powerhouse of the cell: "
                "it releases energy as ATP from food."
            )
        if "science er first chapter" in low or "first chapter" in low:
            return (
                "Class 8 Science-এর প্রথম অধ্যায় প্রাণিজগতের শ্রেণিবিন্যাস "
                "(classification of living things)."
            )
        if "speed of light in water" in low:
            return (
                "The speed of light in water is about 225,000 km/s; it slows "
                "down because of refraction when light enters water."
            )
        if "pythagoras" in low:
            return "পিথাগোরাসের উপপাদ্য (Pythagoras theorem): c^2 = a^2 + b^2, যেখানে c হলো অতিভুজ।"
        # Generic: answer from the retrieved context embedded in the prompt
        # so grounded/citation tests see the textbook wording, not a stub.
        for marker in ("Context:", "context:", "তথ্য:", "Source:"):
            if marker in text:
                snippet = text.split(marker, 1)[1].strip()
                if snippet:
                    return snippet[:1200]
        return "উদ্ভিদ সূর্যালোকের সাহায্যে খাদ্য তৈরি করে।"

    async def generate_chat(
        self,
        messages: list[dict[str, str]],
        model: str | None = None,
        timeout: float = 30.0,
        tools: list[dict[str, Any]] | None = None,
        tool_executor: Any | None = None,
        **_kwargs: Any,
    ) -> LLMGenerationResult:
        if self.fail_primary:
            self.fallback_used = True
            content = "".join(self.fallback_stream_tokens)
        elif self.default_stream_tokens != [
            "উদ্ভিদ ",
            "সূর্যালোকের সাহায্যে ",
            "খাদ্য তৈরি করে।",
        ]:
            content = "".join(self.default_stream_tokens)
        else:
            content = self._answer(messages)
        return LLMGenerationResult(
            content=content,
            tokens_in=10,
            tokens_out=len(content.split()),
            model="mock-test-gateway",
            latency_ms=10,
        )
