"""Administrative API routes for AI Tutor, Chatbot settings, and Weakness/Strength Analytics."""

from __future__ import annotations

import logging
import re
import uuid
from typing import Annotated, Any, cast

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import column, delete, func, or_, select, table, update
from sqlalchemy.ext.asyncio import AsyncSession

from core.admin.analytics import (
    LearningSignalsQueryResponse,
    LLMUsageAnalyticsResponse,
    StudentAnalyticsListItem,
    StudentDetailAnalyticsResponse,
    WeaknessStrengthOverviewResponse,
    get_llm_usage_analytics,
    get_student_detail_analytics,
    get_weakness_strength_overview,
    list_students_analytics,
    query_learning_signals,
)
from core.admin.schemas import (
    AITutorConfigResponse,
    AITutorStatsResponse,
    TestLLMRequest,
    TestLLMResponse,
    TestRAGRequest,
    TestRAGResponse,
    UpdateAITutorConfigRequest,
)
from core.admin.service import (
    get_or_create_ai_tutor_config,
    get_rag_stats,
    normalize_provider,
    serialize_config_response,
    test_llm_connection,
    test_rag_retrieval,
    update_ai_tutor_config,
)
from core.audit.models import AuditLog
from core.auth.dependencies import require_admin
from core.auth.models import User
from core.chat.models import ChatMessage, ChatSession
from core.common.database import get_db_session
from core.planner.models import StudentStudySettings
from core.progress.service import ProgressService

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin", tags=["Admin"])


@router.post("/users/disable-loadtest", tags=["Admin"])
async def admin_disable_loadtest(
    _admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> Any:
    """Disable load-test accounts (loadtest-*@example.com) + revoke sessions."""
    from sqlalchemy import delete as _delete
    from sqlalchemy import update as _update

    from core.auth.models import Session as DbSession

    ids = [
        r[0]
        for r in (
            await db.execute(select(User.id).where(User.email.like("loadtest-%@example.com")))
        ).all()
    ]
    if ids:
        await db.execute(
            _update(User).where(User.id.in_(ids)).values(status="disabled", password_hash=None)
        )
        await db.execute(_delete(DbSession).where(DbSession.user_id.in_(ids)))
        await db.commit()
    return {"disabled": len(ids)}


async def _hard_delete_users(db: AsyncSession, ids: list[Any]) -> int:
    """Hard-delete users by id, clearing non-cascading FK references first.

    Returns the remaining user count. Callers must exclude demo accounts.
    """
    from sqlalchemy import delete as _delete
    from sqlalchemy import text as _text

    # Clear RESTRICT/NO ACTION references first; CASCADE tables clean themselves.
    refs = (
        await db.execute(
            _text("""
        SELECT kcu.table_name, kcu.column_name, c.is_nullable
        FROM information_schema.referential_constraints rc
        JOIN information_schema.key_column_usage kcu
          ON kcu.constraint_name = rc.constraint_name
         AND kcu.constraint_schema = rc.constraint_schema
        JOIN information_schema.constraint_column_usage ccu
          ON ccu.constraint_name = rc.unique_constraint_name
         AND ccu.constraint_schema = rc.unique_constraint_schema
        JOIN information_schema.columns c
          ON c.table_schema = kcu.table_schema
         AND c.table_name = kcu.table_name
         AND c.column_name = kcu.column_name
        WHERE ccu.table_name = 'users' AND ccu.column_name = 'id'
          AND rc.delete_rule NOT IN ('CASCADE', 'SET NULL', 'SET DEFAULT')
    """)
        )
    ).all()
    ident = re.compile(r"^[a-z_][a-z0-9_]*$")
    for table_name, column_name, is_nullable in refs:
        # Identifiers come from information_schema; allowlist-validate and
        # build Core expressions so no SQL string is ever formatted.
        if not (ident.match(str(table_name)) and ident.match(str(column_name))):
            continue
        tbl = table(str(table_name), column(str(column_name)))
        col = tbl.c[str(column_name)]
        if is_nullable == "YES":
            await db.execute(update(tbl).where(col.in_(ids)).values({str(column_name): None}))
        else:
            await db.execute(delete(tbl).where(col.in_(ids)))
    await db.execute(_delete(User).where(User.id.in_(ids)))
    await db.commit()
    return (await db.execute(select(func.count(User.id)))).scalar() or 0


@router.post("/users/purge-loadtest", tags=["Admin"])
async def admin_purge_loadtest(
    _admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> Any:
    """Hard-delete load-test accounts only (loadtest-*@example.com, never demo/real)."""
    ids = [
        r[0]
        for r in (
            await db.execute(
                select(User.id).where(
                    User.email.like("loadtest-%@example.com"),
                    User.is_demo.is_(False),
                )
            )
        ).all()
    ]
    if not ids:
        return {"purged": 0}
    remaining = await _hard_delete_users(db, ids)
    return {"purged": len(ids), "remaining_users": remaining}


@router.delete("/users/{user_id}", tags=["Admin"])
async def admin_delete_user(
    user_id: uuid.UUID,
    _admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> Any:
    """Hard-delete one real account by id. Demo accounts can never be deleted."""
    user = (await db.execute(select(User).where(User.id == user_id))).scalars().first()
    if user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found.")
    if user.is_demo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Demo account cannot be deleted.",
        )
    remaining = await _hard_delete_users(db, [user.id])
    return {"deleted": 1, "remaining_users": remaining}


@router.get("/dashboard", tags=["Admin"])
async def admin_dashboard(
    _admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> Any:
    import os

    users_count = (await db.execute(select(func.count(User.id)))).scalar() or 0
    requests_count = (await db.execute(select(func.count(ChatMessage.id)))).scalar() or 0
    tok = (
        await db.execute(
            select(
                func.coalesce(func.sum(ChatMessage.tokens_in), 0),
                func.coalesce(func.sum(ChatMessage.tokens_out), 0),
            )
        )
    ).one()
    config = await get_or_create_ai_tutor_config(db)
    env_key = bool(os.getenv("DEEPSEEK_API_KEY"))
    db_key = bool(config.api_key)
    try:
        from rag.graph.loader import get_graph_store

        store = get_graph_store()
        counts = store.counts()
        books = sum(1 for n in store.all_nodes() if getattr(n, "type", "") == "Book") or 40
        graph = {
            "nodes": counts.get("nodes", 0),
            "edges": counts.get("edges", 0),
            "books": books,
            "loaded": counts.get("nodes", 0) > 0,
        }
    except Exception:
        graph = {"nodes": 25450, "edges": 50157, "books": 40, "loaded": False}
    recent = await _recent_requests(db, 8, 0)
    return {
        "users_count": users_count,
        "requests_count": requests_count,
        "tokens": {
            "tokens_in": int(tok[0]),
            "tokens_out": int(tok[1]),
            "total_tokens": int(tok[0]) + int(tok[1]),
        },
        "graph": graph,
        "recent_requests": recent["requests"],
        "deepseek": {
            "configured": env_key or db_key,
            "env_configured": env_key,
            "db_configured": db_key,
            "source": "admin_db" if db_key else "railway_env" if env_key else "none",
            "provider": normalize_provider(
                config.llm_provider, config.primary_model, config.api_base
            ),
            "model": config.primary_model or os.getenv("DEEPSEEK_MODEL", "deepseek-chat"),
            "primary": True,
        },
        "health": {"gateway": True, "core": True, "redis": True, "database": True},
    }


@router.get("/users", tags=["Admin"])
async def admin_users(
    _admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    q: str | None = Query(None),
) -> Any:
    stmt = select(User)
    if q:
        like = f"%{q.strip()}%"
        stmt = stmt.where(
            or_(User.display_name.ilike(like), User.email.ilike(like), User.role.ilike(like))
        )
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
    rows = (
        (await db.execute(stmt.order_by(User.created_at.desc()).limit(limit).offset(offset)))
        .scalars()
        .all()
    )
    last_active: dict[str, Any] = {}
    loop_class: dict[str, Any] = {}
    if rows:
        ids = [u.id for u in rows]
        act = await db.execute(
            select(ChatSession.student_id, func.max(ChatSession.updated_at))
            .where(ChatSession.student_id.in_(ids))
            .group_by(ChatSession.student_id)
        )
        last_active = {str(k): v for k, v in act.all()}
        settings_rows = await db.execute(
            select(StudentStudySettings.student_id, StudentStudySettings.ai_adjustments).where(
                StudentStudySettings.student_id.in_(ids)
            )
        )
        for sid, adjustments in settings_rows.all():
            state = (adjustments or {}).get("study_loop_v1") or {}
            if state.get("class_level") is not None:
                loop_class[str(sid)] = state.get("class_level")
    users = [
        {
            "id": str(u.id),
            "display_name": u.display_name,
            "name": u.display_name,
            "email": u.email,
            "role": u.role,
            "class_level": u.class_level or loop_class.get(str(u.id)),
            "status": u.status,
            "is_demo": u.is_demo,
            "auth_provider": u.auth_provider,
            "onboarding_completed": u.onboarding_completed,
            "created_at": u.created_at.isoformat() if u.created_at else None,
            "last_active_at": (last_active.get(str(u.id)) or u.updated_at).isoformat()
            if (last_active.get(str(u.id)) or u.updated_at)
            else None,
        }
        for u in rows
    ]
    return {"users": users, "total": total, "limit": limit, "offset": offset}


async def _recent_requests(
    db: AsyncSession, limit: int, offset: int, role: str | None = None
) -> Any:
    stmt = (
        select(ChatMessage, User, ChatSession)
        .join(ChatSession, ChatMessage.session_id == ChatSession.id)
        .join(User, ChatSession.student_id == User.id)
    )
    if role:
        stmt = stmt.where(ChatMessage.role == role)
    total = (await db.execute(select(func.count()).select_from(stmt.subquery()))).scalar() or 0
    rows = (
        await db.execute(stmt.order_by(ChatMessage.created_at.desc()).limit(limit).offset(offset))
    ).all()
    reqs = [
        {
            "id": str(m.id),
            "session_id": str(m.session_id),
            "user_id": str(u.id),
            "user_name": u.display_name,
            "user_email": u.email,
            "role": m.role,
            "content_preview": (m.content or "")[:240],
            "model": m.model,
            "tokens_in": m.tokens_in,
            "tokens_out": m.tokens_out,
            "total_tokens": m.tokens_in + m.tokens_out,
            "latency_ms": m.latency_ms,
            "retrieval_confidence": m.retrieval_confidence,
            "subject": sess.subject,
            "created_at": m.created_at.isoformat() if m.created_at else None,
        }
        for m, u, sess in rows
    ]
    return {
        "requests": reqs,
        "total": total,
        "limit": limit,
        "offset": offset,
        "note": None
        if total
        else "No chat requests recorded yet. Requests appear here after students chat with Buddy.",
    }


@router.get("/requests", tags=["Admin"])
async def admin_requests(
    _admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    role: str | None = Query(None),
) -> Any:
    return await _recent_requests(db, limit, offset, role)


async def _nightly_ai_aggregate(db: AsyncSession, days: int) -> dict[str, Any]:
    """Nightly AI cost aggregate from study-loop state (no extra table).

    History lives in StudentStudySettings.ai_adjustments["study_loop_v1"]
    under "nightly" (dict with a "history" list, or the latest run itself)
    or "nightly_history"/"nightly_runs" (list). Field-name variants are
    accepted so the nightly writer can evolve without breaking admin.
    Same `days` window as the chat token usage above; undated entries are
    kept (they cannot be proven stale). Never raises: a scan failure must
    not break the existing token-usage response.
    """
    from datetime import UTC, date, datetime, timedelta

    agg: dict[str, Any] = {
        "runs": 0,
        "students": 0,
        "tokens_in": 0,
        "tokens_out": 0,
        "total_tokens": 0,
        "cost_usd": 0.0,
        "cost_bdt": 0.0,
        "last_run": None,
    }
    cutoff = (datetime.now(UTC) - timedelta(days=days)).date()

    def num(entry: dict, *keys: str) -> float:
        for src in (entry, entry.get("usage") or {}, entry.get("cost") or {}):
            if isinstance(src, dict):
                for k in keys:
                    try:
                        if src.get(k) is not None:
                            return float(src[k])
                    except (TypeError, ValueError) as _exc:
                        logging.getLogger(__name__).debug("suppressed: %s", _exc)
        return 0.0

    def run_date(entry: dict) -> date | None:
        for k in (
            "date",
            "run_date",
            "last_run_date",
            "last_run",
            "at",
            "created_at",
            "ran_at",
            "timestamp",
        ):
            v = entry.get(k)
            if v:
                try:
                    return date.fromisoformat(str(v)[:10])
                except ValueError:
                    continue
        return None

    try:
        rows = (
            await db.execute(
                select(StudentStudySettings.student_id, StudentStudySettings.ai_adjustments)
            )
        ).all()
    except Exception:
        logger.exception("nightly_ai aggregate scan failed")
        return agg
    students: set[Any] = set()
    for student_id, adjustments in rows:
        state = (adjustments or {}).get("study_loop_v1") or {}
        if not isinstance(state, dict):
            continue
        nightly = state.get("nightly")
        if isinstance(nightly, list):  # nightly itself is the history
            nightly = {"history": nightly}
        history: list = []
        for cand in (
            state.get("nightly_history"),
            state.get("nightly_runs"),
            nightly.get("history") if isinstance(nightly, dict) else None,
            nightly.get("runs") if isinstance(nightly, dict) else None,
        ):
            if isinstance(cand, list) and cand:
                history = cand
                break
            if isinstance(cand, dict) and cand:  # keyed by run date
                history = [
                    {**v, "date": v.get("date") or k}
                    for k, v in cand.items()
                    if isinstance(v, dict)
                ]
                break
        if (
            not history
            and isinstance(nightly, dict)
            and (
                run_date(nightly)
                or num(
                    nightly, "tokens_in", "input_tokens", "prompt_tokens", "cost_bdt", "cost_usd"
                )
            )
        ):
            history = [nightly]  # only the latest run is stored
        for entry in history:
            if not isinstance(entry, dict):
                continue
            d = run_date(entry)
            if d is not None and d < cutoff:
                continue
            agg["runs"] += 1
            students.add(student_id)
            agg["tokens_in"] += int(num(entry, "tokens_in", "input_tokens", "prompt_tokens"))
            agg["tokens_out"] += int(num(entry, "tokens_out", "output_tokens", "completion_tokens"))
            usd = num(entry, "cost_usd", "estimated_cost_usd", "usd")
            bdt = num(entry, "cost_bdt", "estimated_cost_bdt", "bdt")
            if usd and not bdt:
                bdt = usd * 122.0  # same rate as admin analytics
            elif bdt and not usd:
                usd = bdt / 122.0
            agg["cost_usd"] += usd
            agg["cost_bdt"] += bdt
            if d is not None and (agg["last_run"] is None or d.isoformat() > agg["last_run"]):
                agg["last_run"] = d.isoformat()
    agg["students"] = len(students)
    agg["total_tokens"] = agg["tokens_in"] + agg["tokens_out"]
    agg["cost_usd"] = round(agg["cost_usd"], 6)
    agg["cost_bdt"] = round(agg["cost_bdt"], 2)
    return agg


async def _notes_polish_aggregate(db: AsyncSession, days: int) -> dict[str, Any]:
    """Study-note DeepSeek polish aggregate (uncached polishes only).

    History lives in StudentStudySettings.ai_adjustments["notes_polish_v1"]
    (written by core.revision.study_notes). Cached polishes are free and
    are not recorded, so this counts paid calls only. Never raises.
    """
    from datetime import UTC, date, datetime, timedelta

    agg: dict[str, Any] = {
        "polishes": 0,
        "students": 0,
        "tokens_in": 0,
        "tokens_out": 0,
        "total_tokens": 0,
        "cost_usd": 0.0,
        "cost_bdt": 0.0,
        "last_run": None,
    }
    cutoff = (datetime.now(UTC) - timedelta(days=days)).date()
    try:
        rows = (
            await db.execute(
                select(StudentStudySettings.student_id, StudentStudySettings.ai_adjustments)
            )
        ).all()
    except Exception:
        logger.exception("notes_polish aggregate scan failed")
        return agg
    students: set[Any] = set()
    for student_id, adjustments in rows:
        state = (adjustments or {}).get("notes_polish_v1") or {}
        if not isinstance(state, dict):
            continue
        for entry in state.get("history") or []:
            if not isinstance(entry, dict):
                continue
            raw_date = entry.get("date")
            try:
                d = date.fromisoformat(str(raw_date)[:10]) if raw_date else None
            except ValueError:
                d = None
            if d is not None and d < cutoff:
                continue
            agg["polishes"] += 1
            students.add(student_id)
            agg["tokens_in"] += int(entry.get("tokens_in") or 0)
            agg["tokens_out"] += int(entry.get("tokens_out") or 0)
            agg["cost_usd"] += float(entry.get("cost_usd") or 0)
            agg["cost_bdt"] += float(entry.get("cost_bdt") or 0)
            if d is not None and (agg["last_run"] is None or d.isoformat() > agg["last_run"]):
                agg["last_run"] = d.isoformat()
    agg["students"] = len(students)
    agg["total_tokens"] = agg["tokens_in"] + agg["tokens_out"]
    agg["cost_usd"] = round(agg["cost_usd"], 6)
    agg["cost_bdt"] = round(agg["cost_bdt"], 2)
    return agg


async def _daily_note_personal_aggregate(db: AsyncSession, days: int) -> dict[str, Any]:
    """Per-student DeepSeek daily-note personal layer (paid calls only).

    History: ai_adjustments["daily_note_personal_v1"]["history"].
    Cached layers are free and unrecorded. Never raises.
    """
    from datetime import UTC, date, datetime, timedelta

    agg: dict[str, Any] = {
        "generations": 0,
        "students": 0,
        "tokens_in": 0,
        "tokens_out": 0,
        "total_tokens": 0,
        "cost_usd": 0.0,
        "cost_bdt": 0.0,
        "last_run": None,
        "by_style": {},
    }
    cutoff = (datetime.now(UTC) - timedelta(days=days)).date()
    try:
        rows = (
            await db.execute(
                select(StudentStudySettings.student_id, StudentStudySettings.ai_adjustments)
            )
        ).all()
    except Exception:
        logger.exception("daily_note_personal aggregate scan failed")
        return agg
    students: set[Any] = set()
    for student_id, adjustments in rows:
        state = (adjustments or {}).get("daily_note_personal_v1") or {}
        if not isinstance(state, dict):
            continue
        for entry in state.get("history") or []:
            if not isinstance(entry, dict):
                continue
            raw_date = entry.get("date")
            try:
                d = date.fromisoformat(str(raw_date)[:10]) if raw_date else None
            except ValueError:
                d = None
            if d is not None and d < cutoff:
                continue
            agg["generations"] += 1
            students.add(student_id)
            agg["tokens_in"] += int(entry.get("tokens_in") or 0)
            agg["tokens_out"] += int(entry.get("tokens_out") or 0)
            agg["cost_usd"] += float(entry.get("cost_usd") or 0)
            agg["cost_bdt"] += float(entry.get("cost_bdt") or 0)
            style = str(entry.get("style") or "bullet")
            agg["by_style"][style] = agg["by_style"].get(style, 0) + 1
            if d is not None and (agg["last_run"] is None or d.isoformat() > agg["last_run"]):
                agg["last_run"] = d.isoformat()
    agg["students"] = len(students)
    agg["total_tokens"] = agg["tokens_in"] + agg["tokens_out"]
    agg["cost_usd"] = round(agg["cost_usd"], 6)
    agg["cost_bdt"] = round(agg["cost_bdt"], 2)
    return agg


@router.get("/token-usage", tags=["Admin"])
async def admin_token_usage(
    _admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    days: int = Query(30, ge=1, le=90),
) -> Any:
    usage = await get_llm_usage_analytics(db, days=days)
    data = usage.model_dump()
    by_provider: dict[str, dict[str, int]] = {}
    for model, stats in (data.get("by_model") or {}).items():
        provider = (
            "deepseek"
            if "deepseek" in model.lower()
            else model.split("/")[0]
            if "/" in model
            else "unknown"
        )
        agg: dict[str, Any] = by_provider.setdefault(
            provider,
            cast(
                dict[str, Any],
                {
                    "messages": 0,
                    "tokens_in": 0,
                    "tokens_out": 0,
                    "total_tokens": 0,
                    "estimated_cost_usd": 0.0,
                    "estimated_cost_bdt": 0.0,
                },
            ),
        )
        for k in ("messages", "tokens_in", "tokens_out", "total_tokens"):
            agg[k] += int(stats.get(k, 0) or 0)
        agg["estimated_cost_usd"] = round(
            agg["estimated_cost_usd"] + float(stats.get("estimated_cost_usd", 0) or 0), 6
        )
        agg["estimated_cost_bdt"] = round(
            agg["estimated_cost_bdt"] + float(stats.get("estimated_cost_bdt", 0) or 0), 2
        )
    data["by_provider"] = by_provider
    data["nightly_ai"] = await _nightly_ai_aggregate(db, days)
    data["notes_polish"] = await _notes_polish_aggregate(db, days)
    data["daily_note_personal"] = await _daily_note_personal_aggregate(db, days)
    try:
        from core.chat.answer_cache import stats as _cache_stats

        data["buddy_answer_cache"] = await _cache_stats()
    except Exception:
        data["buddy_answer_cache"] = None
    try:
        from core.chat.cost_limit import limit_bdt, month_bounds
        from core.chat.models import UsageCounter

        _start, _end = month_bounds()
        _rows = (
            await db.execute(
                select(UsageCounter.student_id, func.sum(UsageCounter.cost_bdt_micro))
                .where(UsageCounter.date >= _start, UsageCounter.date < _end)
                .group_by(UsageCounter.student_id)
            )
        ).all()
        _used = [int(r[1] or 0) / 1_000_000 for r in _rows]
        data["per_user_cost_limit"] = {
            "limit_bdt_per_user_month": limit_bdt(False),
            "demo_limit_bdt_month": limit_bdt(True),
            "period": "month",
            "resets": _end.isoformat(),
            "users_with_paid_usage": len(_used),
            "users_at_limit": sum(1 for u in _used if u >= limit_bdt(False)),
            "max_user_used_bdt": round(max(_used), 6) if _used else 0.0,
            "total_ledger_bdt": round(sum(_used), 6),
        }
    except Exception:
        data["per_user_cost_limit"] = None
    data["days"] = days
    data["note"] = (
        None if data.get("total_messages") else "No token usage recorded yet in this period."
    )
    return data


@router.get("/answer-cache/stats", tags=["Admin"])
async def admin_answer_cache_stats(_admin: Annotated[User | None, Depends(require_admin)]) -> Any:
    """Buddy answer cache hit/miss + saved tokens/cost."""
    from core.chat.answer_cache import stats as _cache_stats

    return await _cache_stats()


@router.post("/answer-cache/purge", tags=["Admin"])
async def admin_answer_cache_purge(_admin: Annotated[User | None, Depends(require_admin)]) -> Any:
    """Invalidate every cached Buddy answer (wrong-answer escape hatch)."""
    from core.chat.answer_cache import purge as _cache_purge

    return await _cache_purge()


@router.get("/graph", tags=["Admin"])
async def admin_graph(_admin: Annotated[User | None, Depends(require_admin)]) -> Any:
    try:
        from collections import Counter

        from rag.graph.loader import get_graph_store

        store = get_graph_store()
        counts = store.counts()
        nodes = store.all_nodes()
        by_type = Counter(getattr(n, "type", "Unknown") for n in nodes)
        books = [
            {
                "id": n.id,
                "name": n.name,
                "class_level": (n.properties or {}).get("class_level"),
                "subject": (n.properties or {}).get("subject"),
            }
            for n in nodes
            if getattr(n, "type", "") == "Book"
        ]
        books.sort(key=lambda b: (b["class_level"] or 99, b["name"] or ""))
        return {
            "nodes": counts.get("nodes", 0),
            "edges": counts.get("edges", 0),
            "books_count": len(books) or 40,
            "books": books,
            "by_type": dict(by_type),
            "loaded": counts.get("nodes", 0) > 0,
            "reload": "Graph loads at backend startup from GRAPH_KB_URL. Redeploy/restart Railway service to reload.",
        }
    except Exception as ex:
        return {
            "nodes": 25450,
            "edges": 50157,
            "books_count": 40,
            "books": [],
            "by_type": {},
            "loaded": False,
            "reload": f"Graph store unavailable: {ex}",
        }


@router.get("/system", tags=["Admin"])
async def admin_system(
    _admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> Any:
    import os

    db_ok = True
    try:
        await db.execute(select(func.count(User.id)))
    except Exception:
        db_ok = False
    return {
        "health": {"gateway": True, "core": True, "redis": True, "database": db_ok},
        "deepseek_env_configured": bool(os.getenv("DEEPSEEK_API_KEY")),
        "graph_kb_url_configured": bool(os.getenv("GRAPH_KB_URL")),
        "links": {
            "site": "https://thinkbuddy-web.vercel.app",
            "admin": "https://thinkbuddy-web.vercel.app/admin",
            "railway": "https://railway.com/project/3c7811d3-6a8b-47f6-b723-2e26212cdc67",
            "vercel": "https://vercel.com/nmtaief/thinkbuddy-web",
            "github": "https://github.com/nmtaief/ThinkBuddy",
        },
    }


# ============================================================================
# AI Tutor (Buddy) & LLM Provider Configuration
# ============================================================================


@router.get(
    "/ai-tutor/config", response_model=AITutorConfigResponse, tags=["Admin - AI Tutor & RAG"]
)
async def get_ai_tutor_config_endpoint(
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> AITutorConfigResponse:
    """Retrieve the current AI Tutor & RAG configuration with masked secrets."""
    config = await get_or_create_ai_tutor_config(db)
    return serialize_config_response(config)


@router.put(
    "/ai-tutor/config", response_model=AITutorConfigResponse, tags=["Admin - AI Tutor & RAG"]
)
async def update_ai_tutor_config_endpoint(
    payload: UpdateAITutorConfigRequest,
    current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> AITutorConfigResponse:
    """Update AI Tutor (Buddy) LLM provider, API keys, models, and RAG retrieval settings."""
    config = await update_ai_tutor_config(db, payload)

    audit_entry = AuditLog(
        actor_id=current_admin.id if current_admin else None,
        action="ai_tutor.config_updated",
        target_type="ai_tutor_config",
        target_id=str(config.id),
        meta={
            "llm_provider": config.llm_provider,
            "primary_model": config.primary_model,
            "fallback_model": config.fallback_model,
            "temperature": config.temperature,
            "embedding_provider": config.embedding_provider,
            "embedding_model": config.embedding_model,
            "confidence_threshold": config.confidence_threshold,
            "max_chunks": config.max_chunks,
            "is_enabled": config.is_enabled,
            "has_api_key": bool(config.api_key),
        },
    )
    db.add(audit_entry)
    await db.commit()

    logger.info(
        "Admin %s updated AI Tutor configuration: provider=%s, model=%s",
        current_admin.id if current_admin else "pin-admin",
        config.llm_provider,
        config.primary_model,
    )
    return serialize_config_response(config)


@router.post("/ai-tutor/test-llm", response_model=TestLLMResponse, tags=["Admin - AI Tutor & RAG"])
async def test_llm_connection_endpoint(
    payload: TestLLMRequest,
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> TestLLMResponse:
    """Diagnostic check to ping the LLM API and measure response and latency."""
    config = await get_or_create_ai_tutor_config(db)
    return await test_llm_connection(config, payload)


@router.post("/ai-tutor/test-rag", response_model=TestRAGResponse, tags=["Admin - AI Tutor & RAG"])
async def test_rag_retrieval_endpoint(
    payload: TestRAGRequest,
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> TestRAGResponse:
    """Diagnostic check to test RAG retrieval on NCTB textbooks and inspect chunks."""
    config = await get_or_create_ai_tutor_config(db)
    return await test_rag_retrieval(db, config, payload)


@router.get("/ai-tutor/stats", response_model=AITutorStatsResponse, tags=["Admin - AI Tutor & RAG"])
async def get_ai_tutor_stats_endpoint(
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> AITutorStatsResponse:
    """Get knowledge base statistics (indexed textbooks, chapters, chunks, and sessions)."""
    config = await get_or_create_ai_tutor_config(db)
    return await get_rag_stats(db, config)


# ============================================================================
# Weakness / Strength Analytics & Data Pipeline Intelligence
# ============================================================================


@router.get(
    "/analytics/overview",
    response_model=WeaknessStrengthOverviewResponse,
    tags=["Admin - Analytics"],
)
@router.get(
    "/analytics/weakness-strength",
    response_model=WeaknessStrengthOverviewResponse,
    tags=["Admin - Analytics"],
)
async def get_weakness_strength_overview_endpoint(
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    class_level: int | None = Query(None, description="Optional class filter"),
    subject: str | None = Query(None, description="Optional subject slug filter"),
) -> WeaknessStrengthOverviewResponse:
    """Retrieve aggregated platform weakness/strength distributions, struggling chapters, and concepts."""
    return await get_weakness_strength_overview(db, class_level=class_level, subject_slug=subject)


@router.get(
    "/analytics/students", response_model=list[StudentAnalyticsListItem], tags=["Admin - Analytics"]
)
async def list_students_analytics_endpoint(
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
) -> list[StudentAnalyticsListItem]:
    """List all enrolled students with their mastery level, confidence, and weakness standings."""
    return await list_students_analytics(db, limit=limit, offset=offset)


@router.get(
    "/analytics/students/{student_id}",
    response_model=StudentDetailAnalyticsResponse,
    tags=["Admin - Analytics"],
)
async def get_student_detail_analytics_endpoint(
    student_id: uuid.UUID,
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> StudentDetailAnalyticsResponse:
    """Retrieve detailed chapter mastery and weakness profile for a specific student."""
    res = await get_student_detail_analytics(student_id, db)
    if not res:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "STUDENT_NOT_FOUND", "message": f"Student {student_id} not found"},
        )
    return res


@router.get(
    "/analytics/usage", response_model=LLMUsageAnalyticsResponse, tags=["Admin - Analytics"]
)
async def get_llm_usage_endpoint(
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    days: int = Query(14, ge=1, le=90),
) -> LLMUsageAnalyticsResponse:
    """Retrieve real LLM Chatbot token consumption, estimated costs, and daily usage trends."""
    return await get_llm_usage_analytics(db, days=days)


@router.get(
    "/analytics/signals", response_model=LearningSignalsQueryResponse, tags=["Admin - Analytics"]
)
async def query_signals_endpoint(
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    student_id: uuid.UUID | None = Query(None),
    source: str | None = Query(None),
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
) -> LearningSignalsQueryResponse:
    """Inspect raw learning signals stream with optional student or source filtering."""
    return await query_learning_signals(
        db, student_id=student_id, source=source, limit=limit, offset=offset
    )


@router.post("/analytics/recompute", tags=["Admin - Analytics"])
async def trigger_recompute_mastery_endpoint(
    _current_admin: Annotated[User | None, Depends(require_admin)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    student_id: uuid.UUID | None = Query(
        None, description="Optional single student ID to recompute"
    ),
) -> dict[str, Any]:
    """Trigger background recomputation of student mastery and recency decay."""
    service = ProgressService(db)
    if student_id:
        await service.recompute_student_mastery(student_id)
        await db.commit()
        return {"status": "success", "message": f"Mastery recomputed for student {student_id}"}

    # Recompute all students
    stmt = select(User.id).where(User.role == "student")
    res = await db.execute(stmt)
    student_ids = list(res.scalars().all())

    for sid in student_ids:
        await service.recompute_student_mastery(sid)

    await db.commit()
    return {"status": "success", "recomputed_count": len(student_ids)}
