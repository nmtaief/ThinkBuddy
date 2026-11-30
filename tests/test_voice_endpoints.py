"""Tests for /v1/voice/transcribe and /v1/voice/speak."""

from __future__ import annotations

import types as py_types
from typing import Any

import httpx
import pytest

from core.common.config import settings
from core.main import app
from core.voice.service import VoiceService, prepare_text_for_speech


def test_prepare_text_for_speech_strips_markdown_and_latex() -> None:
    raw = "### সূত্র:\n$$\\frac{a}{b} + \\sqrt{x} = y^2$$\n```python\nprint(1)\n```"
    spoken = prepare_text_for_speech(raw)
    assert "```" not in spoken
    assert "$$" not in spoken
    assert "a by b" in spoken
    assert "square root of x" in spoken
    assert "squared" in spoken


@pytest.mark.asyncio
async def test_voice_transcribe_primary_and_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    import core.voice.router as vr_mod

    # 1. Primary succeeds
    class FakePrimaryModels:
        async def generate_content(self, model: str, contents: Any) -> Any:
            return py_types.SimpleNamespace(text="কোষ বিভাজন কী?")

    primary_svc = VoiceService(
        gemini_client=py_types.SimpleNamespace(
            aio=py_types.SimpleNamespace(models=FakePrimaryModels())
        )
    )
    monkeypatch.setattr(vr_mod, "get_voice_service", lambda: primary_svc)
    headers = {"X-Internal-Service-Token": settings.INTERNAL_SERVICE_TOKEN}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        r1 = await client.post(
            "/v1/voice/transcribe",
            files={"audio": ("test.webm", b"fake-audio-bytes", "audio/webm")},
            data={"subject": "science"},
            headers=headers,
        )
        assert r1.status_code == 200
        assert r1.json()["transcript"] == "কোষ বিভাজন কী?"
        assert r1.json()["model_used"] == settings.GEMINI_TRANSCRIBE_MODEL

        # Invalid MIME rejected with 400
        r_bad = await client.post(
            "/v1/voice/transcribe",
            files={"audio": ("test.txt", b"hello", "text/plain")},
            headers=headers,
        )
        assert r_bad.status_code == 400

    # 2. Primary fails -> falls back to gemini-3.5-flash-lite
    class FakeFallbackModels:
        async def generate_content(self, model: str, contents: Any) -> Any:
            if model == settings.GEMINI_TRANSCRIBE_MODEL:
                raise RuntimeError("tier unavailable")
            return py_types.SimpleNamespace(text="Pythagoras theorem")

    fb_svc = VoiceService(
        gemini_client=py_types.SimpleNamespace(
            aio=py_types.SimpleNamespace(models=FakeFallbackModels())
        )
    )
    monkeypatch.setattr(vr_mod, "get_voice_service", lambda: fb_svc)

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        r2 = await client.post(
            "/v1/voice/transcribe",
            files={"audio": ("test.webm", b"fake-audio-bytes", "audio/webm")},
            headers=headers,
        )
        assert r2.status_code == 200
        assert r2.json()["transcript"] == "Pythagoras theorem"
        assert r2.json()["model_used"] == settings.GEMINI_TRANSCRIBE_FALLBACK_MODEL


@pytest.mark.asyncio
async def test_voice_speak_tts_and_503_browser_fallback(monkeypatch: pytest.MonkeyPatch) -> None:
    import core.voice.router as vr_mod

    class FakeTTSModels:
        async def generate_content(self, model: str, contents: Any, config: Any) -> Any:
            part = py_types.SimpleNamespace(
                inline_data=py_types.SimpleNamespace(data=b"RIFFWAVE", mime_type="audio/wav")
            )
            return py_types.SimpleNamespace(
                candidates=[
                    py_types.SimpleNamespace(content=py_types.SimpleNamespace(parts=[part]))
                ]
            )

    tts_svc = VoiceService(
        gemini_client=py_types.SimpleNamespace(aio=py_types.SimpleNamespace(models=FakeTTSModels()))
    )
    monkeypatch.setattr(vr_mod, "get_voice_service", lambda: tts_svc)
    headers = {"X-Internal-Service-Token": settings.INTERNAL_SERVICE_TOKEN}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        r_ok = await client.post(
            "/v1/voice/speak",
            json={"text": "শাবাশ!", "mood": "celebrating", "language": "bn"},
            headers=headers,
        )
        assert r_ok.status_code == 200
        assert r_ok.content == b"RIFFWAVE"

    # Missing API key -> 503 browser_tts fallback
    monkeypatch.setattr(settings, "GEMINI_API_KEY", None)
    monkeypatch.setattr(vr_mod, "get_voice_service", lambda: VoiceService())
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        r_fb = await client.post(
            "/v1/voice/speak",
            json={"text": "Hello", "mood": "friendly", "language": "en"},
            headers=headers,
        )
        assert r_fb.status_code == 503
        assert r_fb.json()["fallback"] == "browser_tts"


@pytest.mark.asyncio
async def test_voice_rate_limit_returns_429(monkeypatch: pytest.MonkeyPatch) -> None:
    """Per-process in-memory rate limiter returns 429 when per-minute cap is exceeded."""
    import core.voice.router as vr_mod
    from core.common.config import settings
    from core.main import app

    monkeypatch.setenv("VOICE_RATE_LIMIT_PER_MIN", "2")
    vr_mod._minute_buckets.clear()
    vr_mod._day_buckets.clear()

    class _FakeVoiceService:
        async def synthesize_speech(
            self, *, text: str, mood: str = "friendly", language: str = "bn"
        ) -> tuple[bytes, str]:
            return b"RIFF0000WAVE", "audio/wav"

    monkeypatch.setattr(vr_mod, "get_voice_service", lambda: _FakeVoiceService())
    headers = {
        "X-Internal-Service-Token": settings.INTERNAL_SERVICE_TOKEN,
        "X-User-Id": "rate_limit_test_user",
    }

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        for _ in range(2):
            r = await client.post(
                "/v1/voice/speak",
                json={"text": "হ্যালো", "mood": "friendly", "language": "bn"},
                headers=headers,
            )
            assert r.status_code == 200
        r_429 = await client.post(
            "/v1/voice/speak",
            json={"text": "হ্যালো", "mood": "friendly", "language": "bn"},
            headers=headers,
        )
        assert r_429.status_code == 429
        assert r_429.json()["error"]["code"] == "VOICE_RATE_LIMITED"


@pytest.mark.asyncio
async def test_internal_token_rejected_when_missing_or_tampered() -> None:
    """Voice endpoints reject requests missing or presenting an invalid internal service token."""
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        # 1. Missing header -> 403
        r_missing = await client.post(
            "/v1/voice/speak",
            json={"text": "হ্যালো", "mood": "friendly", "language": "bn"},
        )
        assert r_missing.status_code == 403
        assert r_missing.json()["error"]["code"] in ("FORBIDDEN", "FORBIDDEN_INTERNAL_ACCESS")

        # 2. Tampered header -> 403
        r_bad = await client.post(
            "/v1/voice/speak",
            json={"text": "হ্যালো", "mood": "friendly", "language": "bn"},
            headers={"X-Internal-Service-Token": "tampered_token_xyz"},
        )
        assert r_bad.status_code == 403
        assert r_bad.json()["error"]["code"] in ("FORBIDDEN", "FORBIDDEN_INTERNAL_ACCESS")


@pytest.mark.asyncio
async def test_voice_input_limits_return_400(monkeypatch: pytest.MonkeyPatch) -> None:
    """Voice endpoints reject invalid, oversized, or empty input with 400 Bad Request."""
    headers = {"X-Internal-Service-Token": settings.INTERNAL_SERVICE_TOKEN}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        # 1. Audio duration > 60s -> 400
        r_duration = await client.post(
            "/v1/voice/transcribe",
            files={"audio": ("test.webm", b"fake-data", "audio/webm")},
            data={"duration_seconds": 65.0},
            headers=headers,
        )
        assert r_duration.status_code == 400
        assert r_duration.json()["error"]["code"] == "AUDIO_TOO_LONG"

        # 2. Empty audio -> 400
        r_empty = await client.post(
            "/v1/voice/transcribe",
            files={"audio": ("test.webm", b"", "audio/webm")},
            headers=headers,
        )
        assert r_empty.status_code == 400
        assert r_empty.json()["error"]["code"] == "EMPTY_AUDIO"

        # 3. Invalid audio MIME -> 400
        r_mime = await client.post(
            "/v1/voice/transcribe",
            files={"audio": ("test.exe", b"not-audio", "application/octet-stream")},
            headers=headers,
        )
        assert r_mime.status_code == 400
        assert r_mime.json()["error"]["code"] == "INVALID_AUDIO_MIME"

        # 4. Oversized audio > 10MB -> 400
        monkeypatch.setattr(settings, "VOICE_MAX_AUDIO_BYTES", 100)
        r_large = await client.post(
            "/v1/voice/transcribe",
            files={"audio": ("test.webm", b"a" * 150, "audio/webm")},
            headers=headers,
        )
        assert r_large.status_code == 400
        assert r_large.json()["error"]["code"] == "AUDIO_TOO_LARGE"

        # 5. Speak text empty -> 400
        r_text_empty = await client.post(
            "/v1/voice/speak",
            json={"text": "   ", "mood": "friendly", "language": "bn"},
            headers=headers,
        )
        assert r_text_empty.status_code == 400
        assert r_text_empty.json()["error"]["code"] == "INVALID_TEXT"

        # 6. Speak text > 4000 characters -> 400
        r_text_huge = await client.post(
            "/v1/voice/speak",
            json={"text": "a" * 4001, "mood": "friendly", "language": "bn"},
            headers=headers,
        )
        assert r_text_huge.status_code == 400


@pytest.mark.asyncio
async def test_voice_capabilities_and_no_key_mode(monkeypatch: pytest.MonkeyPatch) -> None:
    """Verifies /v1/voice/capabilities returns cloud_voice_available=False in no-key mode and True when enabled."""
    headers = {"X-Internal-Service-Token": settings.INTERNAL_SERVICE_TOKEN}

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        # 1. Missing token -> 403
        r_unauth = await client.get("/v1/voice/capabilities")
        assert r_unauth.status_code == 403

        # 2. No-key mode (default): VOICE_CLOUD_ENABLED=False or GEMINI_API_KEY=""
        monkeypatch.setattr(settings, "VOICE_CLOUD_ENABLED", False)
        monkeypatch.setattr(settings, "GEMINI_API_KEY", "")
        r_nokey = await client.get("/v1/voice/capabilities", headers=headers)
        assert r_nokey.status_code == 200
        data_nokey = r_nokey.json()
        assert data_nokey["cloud_voice_available"] is False
        assert data_nokey["stt_available"] is False
        assert data_nokey["tts_available"] is False
        assert data_nokey["fallback_tts"] == "browser_tts"

        # 3. Enabled later: VOICE_CLOUD_ENABLED=True with valid key
        monkeypatch.setattr(settings, "VOICE_CLOUD_ENABLED", True)
        monkeypatch.setattr(settings, "GEMINI_API_KEY", "valid-paid-gemini-key")
        r_enabled = await client.get("/v1/voice/capabilities", headers=headers)
        assert r_enabled.status_code == 200
        data_enabled = r_enabled.json()
        assert data_enabled["cloud_voice_available"] is True
        assert data_enabled["stt_available"] is True
        assert data_enabled["tts_available"] is True


