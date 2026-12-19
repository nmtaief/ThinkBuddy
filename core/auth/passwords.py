"""Argon2id password hashing and validation helpers (non-blocking via threadpool)."""

from __future__ import annotations

import anyio
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError

# 32 MiB memory_cost, time_cost=2, parallelism=1 — fits constrained container hosts
_HASHER = PasswordHasher(
    time_cost=2,
    memory_cost=32768,
    parallelism=1,
)

# Pre-computed dummy hash for constant-time unknown-email verification
_DUMMY_HASH = _HASHER.hash("thinkbuddy-dummy-password-for-timing-mitigation")

_COMMON_PASSWORDS = frozenset(
    {
        "1234567890",
        "12345678901",
        "password123",
        "qwerty12345",
        "abcdefghij",
        "0000000000",
        "1111111111",
        "letmein1234",
        "welcome1234",
        "thinkbuddy1",
    }
)


def validate_password_strength(password: str) -> str | None:
    """Return an error message if password is too weak, else None."""
    if len(password) < 10:
        return "Password must be at least 10 characters long."
    if password.lower() in _COMMON_PASSWORDS:
        return "Password is too common. Please choose a stronger password."
    return None


def _hash_sync(password: str) -> str:
    return _HASHER.hash(password)


def _verify_sync(password: str, password_hash: str) -> tuple[bool, bool]:
    try:
        _HASHER.verify(password_hash, password)
        return True, _HASHER.check_needs_rehash(password_hash)
    except (VerifyMismatchError, InvalidHashError):
        return False, False


async def hash_password(password: str) -> str:
    """Hash a password with argon2id in a worker thread."""
    return await anyio.to_thread.run_sync(_hash_sync, password)


async def verify_password(password: str, password_hash: str) -> tuple[bool, bool]:
    """Verify a password in a worker thread; returns (is_valid, needs_rehash)."""
    return await anyio.to_thread.run_sync(_verify_sync, password, password_hash)


async def verify_dummy_password(password: str) -> None:
    """Run argon2id verification against a dummy hash to equalize timing."""
    await anyio.to_thread.run_sync(_verify_sync, password, _DUMMY_HASH)
