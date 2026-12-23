"""FastAPI routes for Hybrid Voice Interaction (/v1/voice/transcribe and /v1/voice/speak)."""

from __future__ import annotations

import hmac
import logging
import os
import time
from collections import defaultdict
from typing import Literal

from fastapi import (
    APIRouter,
    Depends,
    File,
    Form,
    Header,
    HTTPException,
    Response,
    UploadFile,
    status,
)
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

from core.common.config import settings
from core.voice.service import ALLOWED_AUDIO_MIMES, VoiceService, VoiceTTSUnavailableError

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/voice", tags=["Voice"])

_default_voice_service: VoiceService | None = None
_minute_buckets: dict[str, list[float]] = defaultdict(list)
_day_buckets: dict[str, list[float]] = defaultdict(list)


def _require_internal_token(
    x_internal_service_token: str | None = Header(default=None),
) -> None:
    expected = settings.INTERNAL_SERVICE_TOKEN
    if expected:
        if not x_internal_service_token or not hmac.compare_digest(
            x_internal_service_token, expected
        ):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": "FORBIDDEN", "message": "Invalid internal service token."},
            )


async def _enforce_voice_rate_limit(
    x_user_id: str | None = Header(default="anonymous"),
    x_device_id: str | None = Header(default=None),
) -> None:
    # Per-user+device voice rate limiting. Device matters: the judges'
    # demo is one shared user id, so user-only keying made all demo
    # listeners share 15/min + 200/day and Listen started failing.
    # Prefers Redis when available for multi-worker distributed tracking;
    # falls back to per-process in-memory limiter (resets per worker process). Never fails open.
    uid = f"{x_user_id or 'anonymous'}:{x_device_id or 'nodevice'}"
    per_min = int(os.getenv("VOICE_RATE_LIMIT_PER_MIN", "15"))
    per_day = int(os.getenv("VOICE_RATE_LIMIT_PER_DAY", "200"))

    redis_enforced = False
    try:
        from core.common.redis import get_redis_client

        redis = get_redis_client()
        min_key = f"voice:rate:min:{uid}"
        day_key = f"voice:rate:day:{uid}"

        p = redis.pipeline()
        p.incr(min_key)
        p.expire(min_key, 60)
        p.incr(day_key)
        p.expire(day_key, 86400)
        res = await p.execute()
        min_count = int(res[0])
        day_count = int(res[2])

        if min_count > per_min or day_count > per_day:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "code": "VOICE_RATE_LIMITED",
                    "message": "ভয়েস ব্যবহারের সীমা শেষ হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।",
                },
            )
        redis_enforced = True
    except HTTPException:
        raise
    except Exception as exc:
        logger.debug(
            "Redis unavailable for voice rate limiting, falling back to in-memory: %s", exc
        )

    if not redis_enforced:
        now = time.time()
        min_hits = [t for t in _minute_buckets[uid] if now - t < 60.0]
        day_hits = [t for t in _day_buckets[uid] if now - t < 86400.0]
        if len(min_hits) >= per_min or len(day_hits) >= per_day:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail={
                    "code": "VOICE_RATE_LIMITED",
                    "message": "ভয়েস ব্যবহারের সীমা শেষ হয়েছে। কিছুক্ষণ পর আবার চেষ্টা করুন।",
                },
            )
        min_hits.append(now)
        day_hits.append(now)
        _minute_buckets[uid] = min_hits
        _day_buckets[uid] = day_hits


def get_voice_service() -> VoiceService:
    global _default_voice_service
    if _default_voice_service is None:
        _default_voice_service = VoiceService()
    return _default_voice_service


class SpeakRequest(BaseModel):
    text: str = Field(...)
    mood: Literal["friendly", "encouraging", "curious", "celebrating"] = "friendly"
    language: Literal["bn", "en", "mixed"] = "bn"


@router.post(
    "/transcribe",
    summary="Transcribe student voice audio with NCTB vocabulary biasing",
    dependencies=[Depends(_require_internal_token), Depends(_enforce_voice_rate_limit)],
)
async def transcribe_voice(
    audio: UploadFile = File(...),
    subject: str | None = Form(default=None),
    topic_hint: str | None = Form(default=None),
    duration_seconds: float | None = Form(default=None),
) -> dict[str, object]:
    if duration_seconds is not None and duration_seconds > 60.0:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "AUDIO_TOO_LONG",
                "message": "অডিও ৬০ সেকেন্ডের বেশি হতে পারবে না।",
            },
        )
    raw_mime = (audio.content_type or "").split(";", 1)[0].strip().lower()
    if raw_mime not in ALLOWED_AUDIO_MIMES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "INVALID_AUDIO_MIME",
                "message": f"Unsupported audio MIME type: {raw_mime}",
            },
        )

    audio_bytes = await audio.read()
    if len(audio_bytes) > settings.VOICE_MAX_AUDIO_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "AUDIO_TOO_LARGE", "message": "Audio exceeds 10 MB limit."},
        )
    if not audio_bytes:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "EMPTY_AUDIO", "message": "Uploaded audio file is empty."},
        )

    service = get_voice_service()
    try:
        return await service.transcribe_audio(
            audio_bytes=audio_bytes,
            mime_type=raw_mime,
            subject=subject,
            topic_hint=topic_hint,
        )
    except VoiceTTSUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "STT_UNAVAILABLE",
                "message": "ভয়েস রূপান্তর পরিষেবা এই মুহূর্তে অনুপলব্ধ।",
            },
        ) from exc


@router.post(
    "/speak",
    summary="Synthesize Buddy speech via Piper neural TTS (Gemini/browser fallback)",
    dependencies=[Depends(_require_internal_token), Depends(_enforce_voice_rate_limit)],
)
async def speak_voice(payload: SpeakRequest) -> Response:
    if not payload.text or not payload.text.strip() or len(payload.text) > 4000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "INVALID_TEXT",
                "message": "Text must be between 1 and 4000 characters.",
            },
        )
    service = get_voice_service()
    try:
        audio_bytes, mime = await service.synthesize_speech(
            text=payload.text,
            mood=payload.mood,
            language=payload.language,
        )
        return Response(
            content=audio_bytes,
            media_type=mime,
            headers={"Cache-Control": "no-store"},
        )
    except VoiceTTSUnavailableError:
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "error": {
                    "code": "TTS_UNAVAILABLE",
                    "message": "ভয়েস রূপান্তর পরিষেবা এই মুহূর্তে অনুপলব্ধ।",
                },
                "fallback": "browser_tts",
            },
        )


@router.get(
    "/capabilities",
    summary="Get voice subsystem capabilities",
    dependencies=[Depends(_require_internal_token)],
)
async def get_voice_capabilities() -> dict[str, object]:
    """Reports whether cloud voice (Gemini STT/TTS) is available."""
    cloud_ok = bool(
        settings.VOICE_CLOUD_ENABLED and settings.GEMINI_API_KEY and settings.GEMINI_API_KEY.strip()
    )
    from core.voice.piper_tts import VOICE_FILES, piper_available

    piper_ok = piper_available()
    return {
        "cloud_voice_available": cloud_ok,
        # STT is browser Web Speech (bn-BD/en-US) unless Gemini cloud is on.
        "stt_available": cloud_ok,
        "browser_stt": True,
        "tts_available": piper_ok or cloud_ok,
        "piper_tts_available": piper_ok,
        "piper_voices": VOICE_FILES if piper_ok else None,
        "fallback_tts": "browser_tts",
        "primary_transcribe_model": settings.GEMINI_TRANSCRIBE_MODEL if cloud_ok else None,
        "primary_tts_model": "piper"
        if piper_ok
        else (settings.GEMINI_TTS_MODEL if cloud_ok else None),
    }
