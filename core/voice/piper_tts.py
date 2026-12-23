"""Free neural TTS via Piper (bn_BD + en_US), RAM-safe for Railway free tier.

Design constraints (1 GB container already holding the GraphRAG index):
- Lazy: nothing loads at import/startup; first speak request loads one voice.
- One voice resident at a time: switching language unloads the previous model.
  Measured peak RSS for load+synth of both voices sequentially: ~186 MB.
- Serialized synthesis (one lock) so concurrent students cannot stack models.
- Small byte-bounded LRU cache for repeated phrases (welcome, common answers).
- Any failure raises PiperUnavailableError; caller falls back to Gemini/browser.

Voices are baked into the Docker image at /app/voices (see Dockerfile.render).
Override with PIPER_VOICE_DIR / PIPER_BN_VOICE / PIPER_EN_VOICE / PIPER_TTS_ENABLED=0.
"""

from __future__ import annotations

import gc
import hashlib
import io
import logging
import os
import re
import threading
import wave
from collections import OrderedDict
from pathlib import Path
from typing import Any

logger = logging.getLogger(__name__)

VOICE_FILES = {
    "bn": os.getenv("PIPER_BN_VOICE", "bn_BD-google-medium"),
    "en": os.getenv("PIPER_EN_VOICE", "en_US-lessac-medium"),
}
_CACHE_MAX_BYTES = int(os.getenv("PIPER_CACHE_MAX_BYTES", str(16 * 1024 * 1024)))
_SAMPLE_RATE = 22050  # both bundled voices


class PiperUnavailableError(RuntimeError):
    pass


def _voice_dir() -> Path:
    env = os.getenv("PIPER_VOICE_DIR")
    if env:
        return Path(env)
    for cand in (Path("/app/voices"), Path(__file__).resolve().parents[2] / "voices"):
        if cand.is_dir():
            return cand
    return Path("/app/voices")


def piper_available() -> bool:
    if os.getenv("PIPER_TTS_ENABLED", "1").strip().lower() in {"0", "false", "no"}:
        return False
    d = _voice_dir()
    return all((d / f"{name}.onnx").is_file() for name in VOICE_FILES.values())


_BN_RE = re.compile(r"[\u0980-\u09FF]")
_LATIN_RE = re.compile(r"[A-Za-z]")


def _segment_language(text: str, default: str) -> str:
    bn = len(_BN_RE.findall(text))
    latin = len(_LATIN_RE.findall(text))
    if bn == 0 and latin == 0:
        return default
    # Bangla voice pronounces embedded English terms well; only switch to the
    # English voice when Latin clearly dominates the segment.
    return "bn" if bn >= latin * 0.35 else "en"


def split_segments(text: str, default: str = "bn") -> list[tuple[str, str]]:
    """Split into (lang, chunk) by sentence, merging neighbours of same lang."""
    parts = re.split(r"(?<=[।.!?\n])\s+", text.strip())
    segments: list[tuple[str, str]] = []
    for part in parts:
        part = part.strip()
        if not part:
            continue
        lang = _segment_language(part, default)
        if segments and segments[-1][0] == lang:
            segments[-1] = (lang, segments[-1][1] + " " + part)
        else:
            segments.append((lang, part))
    return segments or [(default, text.strip())]


class PiperTTS:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._voice: Any = None
        self._voice_lang: str | None = None
        self._cache: OrderedDict[str, bytes] = OrderedDict()
        self._cache_bytes = 0

    def _load(self, lang: str) -> Any:
        if self._voice is not None and self._voice_lang == lang:
            return self._voice
        # Unload previous voice first: never hold bn+en models together.
        self._voice = None
        self._voice_lang = None
        gc.collect()
        model = _voice_dir() / f"{VOICE_FILES[lang]}.onnx"
        if not model.is_file():
            raise PiperUnavailableError(f"Piper voice missing: {model.name}")
        try:
            try:
                from piper_tts import PiperVoice  # piper-tts >= 1.9
            except ImportError:
                from piper import PiperVoice  # older releases
            self._voice = PiperVoice.load(str(model))
        except Exception as exc:
            raise PiperUnavailableError(f"Piper load failed ({lang}): {exc}") from exc
        self._voice_lang = lang
        logger.info("Piper voice loaded: %s", VOICE_FILES[lang])
        return self._voice

    def _synth_pcm(self, lang: str, text: str) -> bytes:
        voice = self._load(lang)
        buf = io.BytesIO()
        with wave.open(buf, "wb") as wf:
            voice.synthesize_wav(text, wf)
        with wave.open(io.BytesIO(buf.getvalue()), "rb") as rf:
            if rf.getframerate() != _SAMPLE_RATE or rf.getnchannels() != 1:
                raise PiperUnavailableError("Unexpected Piper wav format")
            return rf.readframes(rf.getnframes())

    def synthesize(self, text: str, language: str = "bn") -> bytes:
        """Blocking synthesis; call via asyncio.to_thread. Returns WAV bytes."""
        if not piper_available():
            raise PiperUnavailableError("Piper TTS disabled or voices not installed")
        default = "en" if language == "en" else "bn"
        key = hashlib.sha256(f"{default}\0{text}".encode()).hexdigest()
        with self._lock:
            cached = self._cache.get(key)
            if cached is not None:
                self._cache.move_to_end(key)
                return cached
            silence = b"\x00\x00" * int(_SAMPLE_RATE * 0.12)
            pcm_parts: list[bytes] = []
            for lang, chunk in split_segments(text, default):
                pcm_parts.append(self._synth_pcm(lang, chunk))
                pcm_parts.append(silence)
            pcm = b"".join(pcm_parts)
            if len(pcm) < 2000:
                raise PiperUnavailableError("Piper produced empty audio")
            out = io.BytesIO()
            with wave.open(out, "wb") as wf:
                wf.setnchannels(1)
                wf.setsampwidth(2)
                wf.setframerate(_SAMPLE_RATE)
                wf.writeframes(pcm)
            wav = out.getvalue()
            if len(wav) <= _CACHE_MAX_BYTES:
                self._cache[key] = wav
                self._cache_bytes += len(wav)
                while self._cache_bytes > _CACHE_MAX_BYTES and len(self._cache) > 1:
                    _, evicted = self._cache.popitem(last=False)
                    self._cache_bytes -= len(evicted)
            # Voice model is ~100 MB resident; drop it after idle
            # so steady-state RSS is graph+index only. Reload is a
            # local file load on next speak.
            try:
                from core.common.memory import idle_ttl, schedule_idle_unload

                def _unload_voice() -> None:
                    with self._lock:
                        self._voice = None
                        self._voice_lang = None

                schedule_idle_unload(
                    "piper-voice", idle_ttl("PIPER_IDLE_UNLOAD_SECONDS", 300), _unload_voice
                )
            except Exception as _exc:
                logging.getLogger(__name__).debug("suppressed: %s", _exc)
            return wav


piper_tts = PiperTTS()
