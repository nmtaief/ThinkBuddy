"""Resident-memory helpers for the 1 GB Railway container.

Static datasets (notes, revision cards, heading index, Piper voice)
are lazy-loaded and then kept forever by default. On a container
already holding the GraphRAG index that idle residency is what
pushes RSS toward the 1 GB limit, so each dataset schedules an
idle unload: after ``seconds`` without a touch the callback drops
the cached objects and returns freed arenas to the OS. Reload on
next use is a local file decode (milliseconds to ~1 s for Piper),
never a network fetch, so this trades a rare cold reload for a
much lower steady-state RSS. Moving these files to Drive would not
save RAM (they are only resident once loaded) and would add a
network failure mode, so they stay in the image, unloaded.
"""

from __future__ import annotations

import ctypes
import gc
import logging
import os
import threading
from collections.abc import Callable

logger = logging.getLogger(__name__)

_timers: dict[str, threading.Timer] = {}
_lock = threading.Lock()


def malloc_trim() -> None:
    """Return freed heap arenas to the OS (glibc only, best effort).

    CPython's pymalloc arenas and glibc malloc bins otherwise keep
    the build-time peak (graph JSON parse, BM25 counters) resident
    for the life of the process even after the objects are freed.
    """
    gc.collect()
    try:
        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception as _exc:  # non-glibc platform (dev macOS etc.)
        logging.getLogger(__name__).debug("malloc_trim unavailable: %s", _exc)


def idle_ttl(env_name: str, default: int = 900) -> int:
    try:
        return max(0, int(os.getenv(env_name, str(default))))
    except ValueError:
        return default


def schedule_idle_unload(key: str, seconds: int, unload: Callable[[], None]) -> None:
    """(Re)arm the idle-unload timer for ``key``; 0 disables it."""
    if seconds <= 0:
        return

    def _fire() -> None:
        with _lock:
            _timers.pop(key, None)
        try:
            unload()
        except Exception:
            logger.exception("idle unload failed: %s", key)
        malloc_trim()
        logger.info("idle-unloaded %s (RSS returned)", key)

    with _lock:
        old = _timers.pop(key, None)
        if old is not None:
            old.cancel()
        timer = threading.Timer(seconds, _fire)
        timer.daemon = True
        _timers[key] = timer
        timer.start()
