"""Latency fixes: no commit/pre-ping on reads, working parent cache,
parallel Today/parent fetches, cached study-notes meta with ETag/304.

Regression origin: `redis = await get_redis_client()` (the getter is
synchronous) raised TypeError inside the cache try/except, so the parent
dashboard Redis cache silently never worked; every GET also paid a Neon
commit round trip plus a pool pre-ping.
"""

from __future__ import annotations

import json
import time
import uuid
from types import SimpleNamespace
from typing import Any

import pytest

import core.common.database as database
import core.parent.service as parent_service
from core.parent.schemas import (
    ParentProgressSummary,
    ParentRevisionSummary,
    ParentStudentSummary,
    StudentDashboardResponse,
)
from core.parent.service import ParentService
from core.planner.router import _fallback_topics_from
from core.revision import study_notes


def _dashboard(student_id: uuid.UUID) -> StudentDashboardResponse:
    return StudentDashboardResponse(
        student=ParentStudentSummary(
            student_id=student_id, name="Student", class_band="9-10", group="science"
        ),
        progress=ParentProgressSummary(),
        subjects_mastery=[],
        spaced_revision=ParentRevisionSummary(),
        upcoming_exams=[],
        ai_suggestions=[],
        recent_ai_adjustments=[],
    )


class _FakeRedis:
    def __init__(self) -> None:
        self.store: dict[str, str] = {}
        self.deleted: list[str] = []

    async def get(self, key: str) -> str | None:
        return self.store.get(key)

    async def set(self, key: str, value: str, ex: int | None = None) -> None:
        self.store[key] = value

    async def delete(self, key: str) -> None:
        self.deleted.append(key)
        self.store.pop(key, None)


# ---------------------------------------------------------------------------
# database.py: pool pre-ping off, commit only on writes
# ---------------------------------------------------------------------------


def test_pool_pre_ping_disabled() -> None:
    # Pre-ping costs a Neon round trip per checkout; pool_recycle bounds
    # staleness instead. (Test env uses NullPool and sets neither.)
    if "pool_pre_ping" in database.engine_kwargs:
        assert database.engine_kwargs["pool_pre_ping"] is False
        assert database.engine_kwargs["pool_recycle"] == 300


@pytest.mark.parametrize(
    "statement,expected",
    [
        ("SELECT * FROM users", False),
        ("  select 1", False),
        ("INSERT INTO users VALUES (1)", True),
        ("UPDATE users SET x = 1", True),
        ("DELETE FROM users", True),
        ("WITH t AS (SELECT 1) INSERT INTO users SELECT * FROM t", True),
        ("WITH t AS (SELECT 1) SELECT * FROM t", False),
    ],
)
def test_dml_detection(statement: str, expected: bool) -> None:
    assert bool(database._DML_RE.match(statement)) is expected


class _FakeSession:
    def __init__(self, *, dirty: bool = False) -> None:
        self.is_active = True
        self.new: set[Any] = set()
        self.dirty: set[Any] = {object()} if dirty else set()
        self.deleted: set[Any] = set()
        self.commits = 0
        self.rollbacks = 0

    async def __aenter__(self) -> _FakeSession:
        return self

    async def __aexit__(self, *exc: Any) -> None:
        return None

    async def commit(self) -> None:
        self.commits += 1

    async def rollback(self) -> None:
        self.rollbacks += 1


async def _run_get_db_session(
    monkeypatch: pytest.MonkeyPatch, session: _FakeSession, *, dml: bool = False
) -> None:
    monkeypatch.setattr(database, "async_session_factory", lambda: session)
    gen = database.get_db_session()
    yielded = await gen.__anext__()
    assert yielded is session
    if dml:
        flag = database._dml_executed_ctx.get()
        assert flag is not None
        flag[0] = True
    with pytest.raises(StopAsyncIteration):
        await gen.__anext__()


@pytest.mark.asyncio
async def test_read_only_session_skips_commit(monkeypatch: pytest.MonkeyPatch) -> None:
    session = _FakeSession()
    await _run_get_db_session(monkeypatch, session)
    assert session.commits == 0


@pytest.mark.asyncio
async def test_dirty_session_commits(monkeypatch: pytest.MonkeyPatch) -> None:
    session = _FakeSession(dirty=True)
    await _run_get_db_session(monkeypatch, session)
    assert session.commits == 1


@pytest.mark.asyncio
async def test_dml_session_commits(monkeypatch: pytest.MonkeyPatch) -> None:
    session = _FakeSession()
    await _run_get_db_session(monkeypatch, session, dml=True)
    assert session.commits == 1


# ---------------------------------------------------------------------------
# parent/service.py: sync redis getter, mem cache after auth, invalidation
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_parent_dashboard_redis_cache_hit(monkeypatch: pytest.MonkeyPatch) -> None:
    student_id = uuid.uuid4()
    parent_service._DASHBOARD_MEM_CACHE.pop(student_id, None)
    fake = _FakeRedis()
    fake.store[f"thinkbuddy:dashboard:{student_id}"] = _dashboard(student_id).model_dump_json()
    # Sync getter, exactly like core.common.redis.get_redis_client.
    monkeypatch.setattr(parent_service, "get_redis_client", lambda: fake)

    # parent_id == student_id is the same-credentials view: authorization
    # passes without a DB query, then the Redis cache must be read.
    result = await ParentService.get_student_dashboard(
        db=SimpleNamespace(bind=None),  # type: ignore[arg-type]
        parent_id=student_id,
        student_id=student_id,
    )
    assert result.student.student_id == student_id
    # Redis hit also populates the in-process cache.
    assert student_id in parent_service._DASHBOARD_MEM_CACHE
    parent_service._DASHBOARD_MEM_CACHE.pop(student_id, None)


@pytest.mark.asyncio
async def test_parent_dashboard_mem_cache_and_invalidation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    student_id = uuid.uuid4()
    fake = _FakeRedis()
    monkeypatch.setattr(parent_service, "get_redis_client", lambda: fake)
    parent_service._DASHBOARD_MEM_CACHE[student_id] = (
        time.monotonic() + 30,
        _dashboard(student_id),
    )

    result = await ParentService.get_student_dashboard(
        db=SimpleNamespace(bind=None),  # type: ignore[arg-type]
        parent_id=student_id,
        student_id=student_id,
    )
    assert result.student.student_id == student_id

    await ParentService.invalidate_student_dashboard_cache(student_id)
    assert student_id not in parent_service._DASHBOARD_MEM_CACHE
    assert fake.deleted == [f"thinkbuddy:dashboard:{student_id}"]


# ---------------------------------------------------------------------------
# planner/router.py: fallback topics from prefetched data
# ---------------------------------------------------------------------------


def test_fallback_topics_from_routine_state() -> None:
    state = {"topics": [{"id": "t1", "subject": "math"}], "daily_hours": 3}
    topics, daily_mins = _fallback_topics_from(state, ["physics"], 45)
    assert topics == state["topics"]
    assert daily_mins == 180


def test_fallback_topics_from_setups_uses_profile_minutes() -> None:
    topics, daily_mins = _fallback_topics_from({}, ["math", "physics"], 45)
    assert [t["subject"] for t in topics] == ["math", "physics"]
    assert daily_mins == 45


# ---------------------------------------------------------------------------
# revision/study_notes.py: cached meta bytes, ETag, 304
# ---------------------------------------------------------------------------


@pytest.mark.asyncio
async def test_study_notes_meta_etag_and_304() -> None:
    study_notes._META_CACHE.clear()
    user = SimpleNamespace(id=uuid.uuid4(), is_demo=True, class_level=9)
    request = SimpleNamespace(headers={})

    res = await study_notes.study_notes_meta(
        request=request,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
        db=SimpleNamespace(),  # type: ignore[arg-type]
        class_level=9,
    )
    assert res.status_code == 200
    etag = res.headers["etag"]
    assert res.headers["cache-control"] == study_notes.META_CACHE_CONTROL
    payload = json.loads(bytes(res.body))
    assert payload["default_class"] == 9
    assert payload["is_demo_sample"] is True
    assert len(study_notes._META_CACHE) == 1

    conditional = SimpleNamespace(headers={"if-none-match": etag})
    res304 = await study_notes.study_notes_meta(
        request=conditional,  # type: ignore[arg-type]
        current_user=user,  # type: ignore[arg-type]
        db=SimpleNamespace(),  # type: ignore[arg-type]
        class_level=9,
    )
    assert res304.status_code == 304
    assert res304.headers["etag"] == etag
    assert bytes(res304.body) == b""
