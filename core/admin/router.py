"""Administrative API routes for AI Tutor, Chatbot settings, and Weakness/Strength Analytics."""

from __future__ import annotations

import logging
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import RedirectResponse
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.admin import drive as drive_service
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
from core.admin.models import GoogleDriveConnection
from core.admin.schemas import (
    AdminIssuesResponse,
    AdminUserDetailResponse,
    AdminUserListItem,
    AITutorConfigResponse,
    AITutorStatsResponse,
    DriveConnectResponse,
    DriveExportRequest,
    DriveExportResponse,
    DriveStatusResponse,
    TestLLMRequest,
    TestLLMResponse,
    TestRAGRequest,
    TestRAGResponse,
    UpdateAITutorConfigRequest,
    UserActivityResponse,
)
from core.admin.service import (
    get_or_create_ai_tutor_config,
    get_rag_stats,
    serialize_config_response,
    test_llm_connection,
    test_rag_retrieval,
    update_ai_tutor_config,
)
from core.admin.users import (
    get_admin_issues,
    get_admin_user_detail,
    get_user_activity,
    list_admin_users,
)
from core.audit.models import AuditLog
from core.auth.dependencies import require_role
from core.auth.models import User
from core.common.config import settings
from core.common.database import get_db_session
from core.progress.service import ProgressService

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/admin", tags=["Admin"])


# ============================================================================
# AI Tutor (Buddy) & LLM Provider Configuration
# ============================================================================


@router.get(
    "/ai-tutor/config", response_model=AITutorConfigResponse, tags=["Admin - AI Tutor & RAG"]
)
async def get_ai_tutor_config_endpoint(
    _current_admin: Annotated[User, Depends(require_role("admin"))],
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
    current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> AITutorConfigResponse:
    """Update AI Tutor (Buddy) LLM provider, API keys, models, and RAG retrieval settings."""
    config = await update_ai_tutor_config(db, payload)

    audit_entry = AuditLog(
        actor_id=current_admin.id,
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
        current_admin.id,
        config.llm_provider,
        config.primary_model,
    )
    return serialize_config_response(config)


@router.post("/ai-tutor/test-llm", response_model=TestLLMResponse, tags=["Admin - AI Tutor & RAG"])
async def test_llm_connection_endpoint(
    payload: TestLLMRequest,
    _current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> TestLLMResponse:
    """Diagnostic check to ping the LLM API and measure response and latency."""
    config = await get_or_create_ai_tutor_config(db)
    return await test_llm_connection(config, payload)


@router.post("/ai-tutor/test-rag", response_model=TestRAGResponse, tags=["Admin - AI Tutor & RAG"])
async def test_rag_retrieval_endpoint(
    payload: TestRAGRequest,
    _current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> TestRAGResponse:
    """Diagnostic check to test RAG retrieval on NCTB textbooks and inspect chunks."""
    config = await get_or_create_ai_tutor_config(db)
    return await test_rag_retrieval(db, config, payload)


@router.get("/ai-tutor/stats", response_model=AITutorStatsResponse, tags=["Admin - AI Tutor & RAG"])
async def get_ai_tutor_stats_endpoint(
    _current_admin: Annotated[User, Depends(require_role("admin"))],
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
    _current_admin: Annotated[User, Depends(require_role("admin"))],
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
    _current_admin: Annotated[User, Depends(require_role("admin"))],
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
    _current_admin: Annotated[User, Depends(require_role("admin"))],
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
    _current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    days: int = Query(14, ge=1, le=90),
) -> LLMUsageAnalyticsResponse:
    """Retrieve real LLM Chatbot token consumption, estimated costs, and daily usage trends."""
    return await get_llm_usage_analytics(db, days=days)


@router.get(
    "/analytics/signals", response_model=LearningSignalsQueryResponse, tags=["Admin - Analytics"]
)
async def query_signals_endpoint(
    _current_admin: Annotated[User, Depends(require_role("admin"))],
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


@router.get("/users", response_model=list[AdminUserListItem], tags=["Admin - Users"])
async def list_users_endpoint(
    _current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    role: str | None = Query(None, description="Filter by role: student|parent|admin"),
    search: str | None = Query(None, description="Search name, email, or phone"),
) -> list[AdminUserListItem]:
    """List all platform users (students, parents, admins) for the Admin Panel."""
    return await list_admin_users(db, limit=limit, offset=offset, role=role, search=search)


@router.get("/users/{user_id}", response_model=AdminUserDetailResponse, tags=["Admin - Users"])
async def get_user_detail_endpoint(
    user_id: uuid.UUID,
    _current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> AdminUserDetailResponse:
    """User profile plus engagement counters (chats, attempts, signals)."""
    res = await get_admin_user_detail(db, user_id)
    if not res:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "USER_NOT_FOUND", "message": f"User {user_id} not found"},
        )
    return res


@router.get(
    "/users/{user_id}/activity", response_model=UserActivityResponse, tags=["Admin - Users"]
)
async def get_user_activity_endpoint(
    user_id: uuid.UUID,
    _current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    limit: int = Query(20, ge=1, le=100),
) -> UserActivityResponse:
    """Recent activity for one user: learning signals, audit actions, chats, attempts."""
    res = await get_user_activity(db, user_id, limit=limit)
    if not res:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "USER_NOT_FOUND", "message": f"User {user_id} not found"},
        )
    return res


@router.get("/issues", response_model=AdminIssuesResponse, tags=["Admin - Health"])
async def get_admin_issues_endpoint(
    _current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> AdminIssuesResponse:
    """Platform health snapshot with human-readable attention items."""
    return await get_admin_issues(db)


@router.post("/analytics/recompute", tags=["Admin - Analytics"])
async def trigger_recompute_mastery_endpoint(
    _current_admin: Annotated[User, Depends(require_role("admin"))],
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


# ============================================================================
# Google Drive Connect & Export (admin data storage in the admin's own Drive)
# ============================================================================


@router.get("/drive/status", response_model=DriveStatusResponse, tags=["Admin - Drive"])
async def get_drive_status_endpoint(
    current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> DriveStatusResponse:
    """Report whether Drive OAuth is configured and whether this admin connected."""
    conn = await drive_service.get_connection(db, current_admin.id)
    return DriveStatusResponse(
        configured=drive_service.is_drive_configured(),
        connected=conn is not None,
        google_email=conn.google_email if conn else None,
        folder_id=conn.folder_id if conn else None,
        redirect_uri=settings.GOOGLE_DRIVE_REDIRECT_URI,
    )


@router.get("/drive/connect", response_model=DriveConnectResponse, tags=["Admin - Drive"])
async def get_drive_connect_endpoint(
    current_admin: Annotated[User, Depends(require_role("admin"))],
    return_to: str = Query("", description="Web origin to return to after Google consent"),
) -> DriveConnectResponse:
    """Return the Google consent URL for connecting the admin's Drive (drive.file scope)."""
    if not drive_service.is_drive_configured():
        return DriveConnectResponse(
            configured=False,
            auth_url=None,
            message=(
                "Google Drive connect is not configured on the server. Create an OAuth "
                "Web client in Google Cloud Console, register the redirect URI shown in "
                "Drive status, and set GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET on the "
                "Render core service."
            ),
        )
    return DriveConnectResponse(
        configured=True,
        auth_url=drive_service.build_authorization_url(current_admin.id, return_to),
    )


@router.get("/drive/callback", include_in_schema=False, tags=["Admin - Drive"])
async def drive_callback_endpoint(
    db: Annotated[AsyncSession, Depends(get_db_session)],
    code: str | None = None,
    state: str | None = None,
    error: str | None = None,
) -> RedirectResponse:
    """Google OAuth redirect target. Authenticated by the HMAC-signed state (no JWT)."""
    payload = drive_service.verify_state(state) if state else None
    return_to = (
        drive_service.validate_return_origin(str(payload.get("return_to", "")))
        if payload
        else drive_service.validate_return_origin("")
    )

    def _redirect(result: str) -> RedirectResponse:
        return RedirectResponse(url=f"{return_to}/?drive={result}", status_code=302)

    if error or not code or payload is None:
        return _redirect("error")
    try:
        admin_id = uuid.UUID(str(payload.get("admin_id", "")))
    except (ValueError, TypeError):
        return _redirect("error")

    admin = (await db.execute(select(User).where(User.id == admin_id))).scalar_one_or_none()
    if admin is None or admin.role != "admin":
        return _redirect("error")
    if not drive_service.is_drive_configured():
        return _redirect("not_configured")

    try:
        tokens = await drive_service.exchange_code(code)
    except Exception as exc:  # noqa: BLE001 - redirect with a generic error, never leak details
        logger.warning("Drive callback with Google failed: %s", exc)
        return _redirect("error")

    refresh_token = tokens.get("refresh_token")
    if not refresh_token:
        return _redirect("error")

    google_email = await drive_service.fetch_google_email(str(tokens.get("access_token", "")))
    await drive_service.save_connection(db, admin_id, google_email, str(refresh_token), None)
    db.add(
        AuditLog(
            actor_id=admin_id,
            action="admin.drive_connected",
            target_type="google_drive_connection",
            target_id=str(admin_id),
            meta={"google_email": google_email},
        )
    )
    await db.commit()
    return _redirect("connected")


@router.post("/drive/export", response_model=DriveExportResponse, tags=["Admin - Drive"])
async def post_drive_export_endpoint(
    payload: DriveExportRequest,
    current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> DriveExportResponse:
    """Upload one student's profile + strength/weakness insights to the admin's Drive."""
    try:
        result = await drive_service.export_student_insights(
            db, current_admin.id, payload.student_id
        )
    except LookupError:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "STUDENT_NOT_FOUND", "message": "Student not found"},
        ) from None
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={"code": "DRIVE_NOT_CONNECTED", "message": str(exc)},
        ) from None
    except Exception as exc:  # noqa: BLE001 - upstream Drive failure surfaced as 502
        logger.warning("Drive export failed for student %s: %s", payload.student_id, exc)
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail={"code": "DRIVE_EXPORT_FAILED", "message": "Google Drive export failed."},
        ) from None

    db.add(
        AuditLog(
            actor_id=current_admin.id,
            action="admin.drive_export",
            target_type="student_insights",
            target_id=str(payload.student_id),
            meta={"file_id": result.get("file_id"), "file_name": result.get("name")},
        )
    )
    await db.commit()
    return DriveExportResponse(
        file_id=result.get("file_id"),
        name=str(result.get("name") or "export.json"),
        web_view_link=result.get("web_view_link"),
        student_id=payload.student_id,
    )


@router.delete("/drive", tags=["Admin - Drive"])
async def delete_drive_connection_endpoint(
    current_admin: Annotated[User, Depends(require_role("admin"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    """Disconnect the admin's Google Drive (deletes the stored refresh token)."""
    await db.execute(
        delete(GoogleDriveConnection).where(GoogleDriveConnection.admin_user_id == current_admin.id)
    )
    await db.commit()
    return {"status": "disconnected"}
