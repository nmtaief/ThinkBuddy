"""Database setup, async engine, sessions, and readiness checks with pgvector support."""

import asyncio
import contextvars
import logging
import os
import re
import sys
import time
import uuid
from collections.abc import AsyncGenerator, Awaitable, Callable
from typing import Any, TypeVar

from sqlalchemy import event, text
from sqlalchemy.exc import OperationalError
from sqlalchemy.ext.asyncio import (
    AsyncEngine,
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase
from sqlalchemy.pool import NullPool

from core.common.config import settings

logger = logging.getLogger(__name__)


class Base(DeclarativeBase):
    """Base declarative class for all SQLAlchemy entities in ThinkBuddy."""

    pass


# Global engine and sessionmaker

is_test = settings.ENVIRONMENT.lower() in {"testing", "test"}
is_worker = bool(os.getenv("IS_WORKER") or ("celery" in sys.argv[0].lower() if sys.argv else False))

engine_kwargs: dict[str, Any] = {
    "echo": (settings.ENVIRONMENT == "development" and settings.LOG_LEVEL == "DEBUG"),
}
if "postgresql+asyncpg" in (settings.DATABASE_URL or ""):
    engine_kwargs["connect_args"] = {
        "statement_cache_size": 0,
        "prepared_statement_cache_size": 0,
        "prepared_statement_name_func": lambda: f"__asyncpg_{uuid.uuid4().hex}__",
        "timeout": 10,
        "command_timeout": 30,
    }

if is_test:
    engine_kwargs["poolclass"] = NullPool
elif is_worker:
    engine_kwargs["pool_size"] = settings.WORKER_DB_POOL_SIZE
    engine_kwargs["max_overflow"] = settings.WORKER_DB_MAX_OVERFLOW
    engine_kwargs["pool_timeout"] = settings.DB_POOL_TIMEOUT
    engine_kwargs["pool_pre_ping"] = (
        False  # pre-ping costs a Neon round trip per checkout; pool_recycle=300 bounds staleness
    )
    engine_kwargs["pool_recycle"] = 300
    engine_kwargs["pool_use_lifo"] = True
else:
    engine_kwargs["pool_size"] = settings.DB_POOL_SIZE
    engine_kwargs["max_overflow"] = settings.DB_MAX_OVERFLOW
    engine_kwargs["pool_timeout"] = settings.DB_POOL_TIMEOUT
    engine_kwargs["pool_pre_ping"] = (
        False  # pre-ping costs a Neon round trip per checkout; pool_recycle=300 bounds staleness
    )
    engine_kwargs["pool_recycle"] = 300
    # LIFO: reuse the hottest connections and let idle ones age out
    # (Neon pooled endpoint + scale-to-zero friendly), instead of
    # round-robining 20+ connections open in one small container.
    engine_kwargs["pool_use_lifo"] = True

engine: AsyncEngine = create_async_engine(
    settings.DATABASE_URL,
    **engine_kwargs,
)

# Context variable for per-request database query tracking (mutable container for cross-task visibility)
db_query_stats_ctx: contextvars.ContextVar[list[float] | None] = contextvars.ContextVar(
    "db_query_stats", default=None
)

# Mutable container (same cross-task pattern as db_query_stats_ctx) set by
# get_db_session; the cursor event below flips it when a write statement
# runs so read-only requests can skip the commit round trip to Neon.
_dml_executed_ctx: contextvars.ContextVar[list[bool] | None] = contextvars.ContextVar(
    "dml_executed", default=None
)

_DML_RE = re.compile(
    r"^\s*(?:insert|update|delete|merge)\b|^\s*with\b[^;]*\b(?:insert|update|delete)\b",
    re.IGNORECASE | re.DOTALL,
)


def reset_db_query_stats() -> None:
    """Reset query count and elapsed query time for the active request task."""
    db_query_stats_ctx.set([0.0, 0.0])


def get_db_query_stats() -> tuple[int, float]:
    """Return (query_count, total_db_time_seconds) for the current request context."""
    stats = db_query_stats_ctx.get(None) or [0.0, 0.0]
    return int(stats[0]), stats[1]


@event.listens_for(engine.sync_engine, "before_cursor_execute")
def before_cursor_execute(
    conn: Any, cursor: Any, statement: Any, parameters: Any, context: Any, executemany: Any
) -> None:
    conn.info.setdefault("query_start_stack", []).append(time.perf_counter())
    flag = _dml_executed_ctx.get()
    if flag is not None and not flag[0] and isinstance(statement, str) and _DML_RE.match(statement):
        flag[0] = True


@event.listens_for(engine.sync_engine, "after_cursor_execute")
def after_cursor_execute(
    conn: Any, cursor: Any, statement: Any, parameters: Any, context: Any, executemany: Any
) -> None:
    stack = conn.info.get("query_start_stack")
    start_time = stack.pop() if stack else time.perf_counter()
    elapsed = max(0.0, time.perf_counter() - start_time)
    stats = db_query_stats_ctx.get()
    if stats is None:
        stats = [0.0, 0.0]
        db_query_stats_ctx.set(stats)
    stats[0] += 1.0
    stats[1] += elapsed


@event.listens_for(engine.sync_engine, "handle_error")
def handle_error(exception_context: Any) -> None:
    conn = getattr(exception_context, "connection", None)
    stack = conn.info.get("query_start_stack") if conn else None
    if stack:
        start_time = stack.pop()
        elapsed = max(0.0, time.perf_counter() - start_time)
        stats = db_query_stats_ctx.get()
        if stats is None:
            stats = [0.0, 0.0]
            db_query_stats_ctx.set(stats)
        stats[0] += 1.0
        stats[1] += elapsed


async_session_factory = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
    autocommit=False,
    autoflush=False,
)

# Standard alias for session factory
AsyncSessionLocal = async_session_factory


async def get_db_session() -> AsyncGenerator[AsyncSession, None]:
    """Dependency for obtaining an asynchronous database session.

    Commits only when the handler actually wrote something (pending ORM
    changes or a DML statement). Clean read-only sessions skip the commit,
    which was a full Neon round trip on every GET.
    """
    dml_flag = [False]
    _dml_executed_ctx.set(dml_flag)
    async with async_session_factory() as session:
        try:
            yield session
            if session.is_active and (
                dml_flag[0] or session.new or session.dirty or session.deleted
            ):
                await session.commit()
        except Exception:
            if session.is_active:
                await session.rollback()
            raise


T = TypeVar("T")


async def with_db_retry[T](
    fn: Callable[[], Awaitable[T]],
    *,
    attempts: int = 3,
    base_delay: float = 0.4,
) -> T:
    """Retry transient DB connection/timeout errors with exponential backoff."""
    last_exc: Exception | None = None
    for attempt in range(1, attempts + 1):
        try:
            return await fn()
        except (OperationalError, TimeoutError, ConnectionError, OSError) as exc:
            last_exc = exc
            if attempt == attempts:
                break
            delay = base_delay * (2 ** (attempt - 1))
            logger.warning(
                "Transient DB connection error (attempt %d/%d, retrying in %.2fs): %s",
                attempt,
                attempts,
                delay,
                type(exc).__name__,
            )
            await asyncio.sleep(delay)
    if last_exc is not None:
        raise last_exc
    raise RuntimeError("DB retry failed")


async def check_database_ready() -> tuple[bool, str]:
    """Check database connectivity and verify essential extensions (pgvector)."""
    try:

        async def _probe() -> tuple[bool, str]:
            async with engine.connect() as conn:
                result = await conn.execute(text("SELECT 1"))
                if result.scalar() != 1:
                    return False, "Database check returned unexpected result"

                ext_check = await conn.execute(
                    text("SELECT extname FROM pg_extension WHERE extname = 'vector'")
                )
                has_vector = ext_check.scalar() is not None
                if not has_vector:
                    return True, "Connected (warning: 'vector' extension not yet enabled)"

                return True, "Database healthy and vector extension verified"

        return await with_db_retry(_probe)
    except Exception as exc:  # noqa: BLE001
        logger.error("Database readiness check failed: %s", exc)
        return False, str(exc)
