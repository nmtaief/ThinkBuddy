"""ThinkBuddy Core Service application entrypoint."""

import logging
import os
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from typing import Any

from fastapi import Depends, FastAPI, HTTPException, Request, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from core.common.auth import verify_internal_service_token
from core.common.config import settings
from core.common.database import check_database_ready, get_db_session
from core.common.logging import RequestIDMiddleware, request_id_ctx, setup_logging
from core.common.metrics import metrics_endpoint, metrics_middleware
from core.common.redis import check_redis_ready, close_redis
from core.common.sentry import init_sentry
from core.common.telemetry import setup_telemetry

logger = logging.getLogger(__name__)

# Setup structured logging
setup_logging(service_name=settings.OTEL_SERVICE_NAME, log_level=settings.LOG_LEVEL)


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Application startup and shutdown hooks."""
    if settings.ENVIRONMENT == "production":
        pub_domain = getattr(settings, "PUBLIC_DOMAIN", None) or os.getenv("PUBLIC_DOMAIN")
        if not pub_domain or pub_domain.strip() in {"localhost", "127.0.0.1", "placeholder"}:
            raise RuntimeError(
                "Production configuration refuses to start without an explicit PUBLIC_DOMAIN environment variable."
            )
    init_sentry(
        dsn=getattr(settings, "SENTRY_DSN", None),
        environment=settings.ENVIRONMENT,
    )
    setup_telemetry(
        service_name=settings.OTEL_SERVICE_NAME,
        enabled=settings.OTEL_ENABLED,
        endpoint=settings.OTEL_EXPORTER_OTLP_ENDPOINT,
    )
    # GraphRAG knowledge base: load in background. Blocking lifespan
    # on the 97MB Drive download + JSON parse meant Core's port never
    # opened while loading (and an OOM there restart-looped the whole
    # service: gateway up, demo login 503). Now Core serves login /
    # routine / revision immediately; Buddy retrieval waits on the
    # loader lock until the graph + index are ready.
    app.state.graph_nodes = 0
    app.state.graph_edges = 0
    app.state.graph_error = None

    def _load_graph() -> None:
        try:
            from rag.graph.loader import get_graph_store
            from rag.graph.retrieval import HybridGraphRetriever

            store = get_graph_store()
            counts = store.counts()
            app.state.graph_nodes = counts.get("nodes", 0)
            app.state.graph_edges = counts.get("edges", 0)
            logger.info("GraphRAG KB ready: %s", counts)
            HybridGraphRetriever(store)._ensure_index()
            logger.info("GraphRAG index prebuilt")
        except Exception as ex:
            app.state.graph_error = str(ex)
            logger.critical("GraphRAG KB load failed: %s", ex, exc_info=True)

    import threading

    threading.Thread(target=_load_graph, daemon=True, name="rag-load").start()

    def _memory_guard() -> None:
        # 1GB container: warn + return freed arenas before OOM kill.
        import gc
        import time as _time

        while True:
            _time.sleep(60)
            try:
                rss_kb = 0
                with open("/proc/self/status") as fh:
                    for line in fh:
                        if line.startswith("VmRSS:"):
                            rss_kb = int(line.split()[1])
                            break
                app.state.rss_mb = rss_kb // 1024
                if rss_kb > 880 * 1024:
                    logger.warning("Memory guard: RSS %sMB, gc+trim", rss_kb // 1024)
                    gc.collect()
                    import ctypes

                    ctypes.CDLL("libc.so.6").malloc_trim(0)
            except Exception as _exc:
                logging.getLogger(__name__).debug("suppressed: %s", _exc)

    threading.Thread(target=_memory_guard, daemon=True, name="mem-guard").start()
    # Nightly AI planner: 12:00 Asia/Dhaka asyncio cron (env
    # NIGHTLY_AI_ENABLED, default true). Started here, cancelled below.
    nightly_task = None
    try:
        from core.planner.nightly import start_nightly_scheduler

        nightly_task = start_nightly_scheduler()
    except Exception:
        logger.exception("Nightly AI planner scheduler failed to start")
    app.state.nightly_task = nightly_task
    try:
        yield
    finally:
        if nightly_task is not None:
            nightly_task.cancel()
            try:
                await nightly_task
            except BaseException:  # CancelledError on shutdown is expected
                if not nightly_task.cancelled():
                    raise
        await close_redis()


is_local = settings.is_local

app = FastAPI(
    title="ThinkBuddy Core Service",
    description="Core business logic, data models, domain modules, and persistence for ThinkBuddy.",
    version="0.1.0",
    docs_url="/docs" if is_local else None,
    redoc_url=None,  # Redoc disabled across all environments
    openapi_url="/openapi.json" if is_local else None,
    lifespan=lifespan,
)

# Correlation ID and structured HTTP logging middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.CORS_ORIGINS,
    allow_origin_regex=r"https://thinkbuddy-web(-nmtaief)?\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(RequestIDMiddleware)
app.middleware("http")(metrics_middleware)


@app.get("/metrics", tags=["Observability"])
async def get_metrics(request: Request) -> Any:
    """Prometheus metrics: token-gated, never public (see gateway)."""
    import hmac as _hmac

    expected = os.getenv("METRICS_TOKEN") or os.getenv("INTERNAL_SERVICE_TOKEN") or ""
    provided = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    if not expected or not provided or not _hmac.compare_digest(provided, expected):
        return JSONResponse(
            status_code=status.HTTP_404_NOT_FOUND,
            content={"error": {"code": "NOT_FOUND", "message": "Endpoint not found"}},
        )
    return metrics_endpoint()


@app.get("/healthz", tags=["Health"])
async def healthz() -> dict[str, str]:
    """Liveness probe. Returns 200 OK if service process is alive."""
    return {"status": "ok", "service": "core"}


@app.get("/health/rag", tags=["Health"])
async def health_rag() -> JSONResponse:
    """GraphRAG health: graph counts and syllabus chapters."""
    graph_counts = {"nodes": 0, "edges": 0}
    try:
        from rag.graph.loader import get_graph_store

        graph_counts = get_graph_store().counts()
    except Exception as exc:
        logger.warning("Graph health check error: %s", exc)
    syllabus_chapters_count = 0
    try:
        from rag.syllabus_index import get_syllabus_index_store

        s_store = get_syllabus_index_store()
        s_store.load()
        syllabus_chapters_count = len(s_store.list_entries())
    except Exception as exc:
        logger.warning("SyllabusIndex health check error: %s", exc)
    configured_providers: list[str] = []
    if settings.GEMINI_API_KEY and settings.GEMINI_API_KEY.strip():
        configured_providers.append("gemini")
    if settings.DEEPSEEK_API_KEY and settings.DEEPSEEK_API_KEY.strip():
        configured_providers.append("deepseek")
    if settings.ANTHROPIC_API_KEY and settings.ANTHROPIC_API_KEY.strip():
        configured_providers.append("claude")
    ready = graph_counts.get("nodes", 0) > 0
    return JSONResponse(
        status_code=status.HTTP_200_OK if ready else status.HTTP_503_SERVICE_UNAVAILABLE,
        content={
            "graph_ready": ready,
            "graph_nodes": graph_counts.get("nodes", 0),
            "graph_edges": graph_counts.get("edges", 0),
            "syllabus_chapters_count": syllabus_chapters_count,
            "configured_providers": configured_providers,
        },
    )


@app.get("/readyz", tags=["Health"])
async def readyz() -> JSONResponse:
    """Readiness probe. Checks connectivity to PostgreSQL and Redis."""
    db_ok, db_msg = await check_database_ready()
    redis_ok, redis_msg = await check_redis_ready()

    is_ready = db_ok and redis_ok
    payload: dict[str, Any] = {
        "status": "ready" if is_ready else "not_ready",
        "service": "core",
        "checks": {
            "database": {"ok": db_ok, "detail": db_msg},
            "redis": {"ok": redis_ok, "detail": redis_msg},
        },
    }

    status_code = status.HTTP_200_OK if is_ready else status.HTTP_503_SERVICE_UNAVAILABLE
    return JSONResponse(status_code=status_code, content=payload)


@app.get("/health", tags=["Health"])
async def comprehensive_health() -> JSONResponse:
    """Comprehensive health endpoint reporting GraphRAG, DB, and LLM reachability."""
    db_ok, db_msg = await check_database_ready()
    graph_nodes = int(getattr(app.state, "graph_nodes", 0))

    # Check LLM reachability (without leaking key)
    llm_reachable = False
    llm_detail = "unconfigured"
    try:
        from core.chat.llm import get_active_llm_gateway

        async for session in get_db_session():
            gw = await get_active_llm_gateway(session)
            if gw:
                import httpx

                gw_key = getattr(gw, "api_key", None)
                gw_base = getattr(gw, "api_base", None)
                headers = {"Authorization": f"Bearer {gw_key}"} if gw_key else {}
                if gw_base:
                    async with httpx.AsyncClient(timeout=3.0) as client:
                        # Check Ollama / local, DeepSeek, or OpenRouter
                        if (
                            "11434" in str(gw_base)
                            or "ollama" in str(gw_base)
                            or "deepseek" in str(gw_base)
                        ):
                            resp = await client.get(f"{gw_base}/models", headers=headers)
                        else:
                            resp = await client.get(f"{gw_base}/auth/key", headers=headers)
                    if resp.status_code == 200:
                        llm_reachable = True
                        llm_detail = "reachable"
                    elif resp.status_code == 401:
                        llm_detail = "expired_api_key"
                    else:
                        llm_detail = f"http_{resp.status_code}"
            break
    except Exception as ex:
        llm_detail = f"error: {str(ex)[:100]}"

    is_healthy = db_ok and graph_nodes > 0 and llm_reachable
    status_str = "healthy" if is_healthy else "degraded"

    payload = {
        "status": status_str,
        "service": "core",
        "db_reachable": db_ok,
        "db_detail": db_msg,
        "graph_nodes": graph_nodes,
        "graph_edges": int(getattr(app.state, "graph_edges", 0)),
        "llm_reachable": llm_reachable,
        "llm_status": llm_detail,
    }
    code = status.HTTP_200_OK if db_ok else status.HTTP_503_SERVICE_UNAVAILABLE
    return JSONResponse(status_code=code, content=payload)


# Include domain modules with internal service token protection
# Modules: auth, families, curriculum, planner, questions, quiz, reviews, chat, progress,
#          revision, notifications, devices, entitlements, admin, audit
from core.admin.router import router as admin_router  # noqa: E402
from core.audit.router import router as audit_router  # noqa: E402
from core.auth.router import router as auth_router  # noqa: E402
from core.chat.router import router as chat_router  # noqa: E402
from core.curriculum.router import router as curriculum_router  # noqa: E402
from core.devices.router import router as devices_router  # noqa: E402
from core.entitlements.router import router as entitlements_router  # noqa: E402
from core.families.router import router as families_router  # noqa: E402
from core.hsc.router import router as hsc_router  # noqa: E402
from core.notifications.router import router as notifications_router  # noqa: E402
from core.parent.router import router as parent_router  # noqa: E402
from core.planner.admin_router import router as planner_admin_router  # noqa: E402
from core.planner.router import router as planner_router  # noqa: E402
from core.planner.study_loop_router import router as study_loop_router  # noqa: E402
from core.privacy.router import router as privacy_router  # noqa: E402
from core.progress.router import router as progress_router  # noqa: E402
from core.questions.router import router as questions_router  # noqa: E402
from core.quiz.admin_router import router as quiz_admin_router  # noqa: E402
from core.quiz.question_bank_router import router as question_bank_router  # noqa: E402
from core.quiz.router import router as quiz_router  # noqa: E402
from core.rag_tools.router import router as rag_tools_router  # noqa: E402
from core.reviews.router import router as reviews_router  # noqa: E402
from core.revision.daily_notes import router as daily_notes_router  # noqa: E402
from core.revision.revision_cards import router as revision_cards_router  # noqa: E402
from core.revision.router import router as revision_router  # noqa: E402
from core.revision.study_notes import router as study_notes_router  # noqa: E402
from core.revision.topper_parts import router as topper_parts_router  # noqa: E402
from core.voice.router import router as voice_router  # noqa: E402

internal_routers = [
    auth_router,
    families_router,
    curriculum_router,
    planner_router,
    study_loop_router,
    planner_admin_router,
    questions_router,
    quiz_router,
    quiz_admin_router,
    question_bank_router,
    rag_tools_router,
    reviews_router,
    chat_router,
    progress_router,
    revision_router,
    revision_cards_router,
    study_notes_router,
    daily_notes_router,
    topper_parts_router,
    notifications_router,
    parent_router,
    privacy_router,
    devices_router,
    entitlements_router,
    admin_router,
    audit_router,
    voice_router,
    hsc_router,
]


@app.exception_handler(HTTPException)
async def core_http_exception_handler(_request: Any, exc: HTTPException) -> JSONResponse:
    request_id = request_id_ctx.get() or ""
    detail: Any = exc.detail
    if isinstance(detail, dict):
        if "error" in detail and isinstance(detail["error"], dict):
            code = detail["error"].get("code", "ERROR")
            message = detail["error"].get("message", str(detail))
        else:
            code = detail.get("code", "ERROR")
            message = detail.get("message", str(detail))
    else:
        code = "HTTP_ERROR"
        message = str(detail)
    return JSONResponse(
        status_code=exc.status_code,
        content={"error": {"code": code, "message": message, "request_id": request_id}},
        headers=getattr(exc, "headers", None),
    )


@app.exception_handler(Exception)
async def core_unhandled_exception_handler(_request: Any, exc: Exception) -> JSONResponse:
    from fastapi.exceptions import RequestValidationError
    from sqlalchemy.exc import SQLAlchemyError

    request_id = request_id_ctx.get() or ""
    if isinstance(exc, RequestValidationError):
        return JSONResponse(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            content={
                "error": {
                    "code": "VALIDATION_ERROR",
                    "message": "Request validation failed.",
                    "details": exc.errors(),
                    "request_id": request_id,
                }
            },
        )
    if isinstance(exc, SQLAlchemyError):
        # Full traceback in logs + exception class in body: the old
        # handler logged only the class name with an empty request_id,
        # which made the 2026-12-22 chat 503 undiagnosable from outside.
        logger.exception("Core DB error [%s]: %s", request_id, type(exc).__name__)
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content={
                "error": {
                    "code": "DATABASE_UNAVAILABLE",
                    "detail": type(exc).__name__,
                    "message": "ডেটাবেস সংযোগে সাময়িক সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।",
                    "request_id": request_id,
                }
            },
        )
    logger.exception("Core unhandled exception [%s]: %s", request_id, type(exc).__name__)
    return JSONResponse(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        content={
            "error": {
                "code": "INTERNAL_ERROR",
                "message": "সার্ভারে অপ্রত্যাশিত সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।",
                "request_id": request_id,
            }
        },
    )


for router in internal_routers:
    # Mount with /v1 prefix per docs/04_API_CONTRACT.md
    app.include_router(
        router,
        prefix="/v1",
        dependencies=[Depends(verify_internal_service_token)],
    )
    # Also mount at root for internal compatibility
    app.include_router(
        router,
        dependencies=[Depends(verify_internal_service_token)],
    )
