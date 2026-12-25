"""Chat module endpoints with Secure Quiz lockout and SSE streaming support.

Per docs/04_API_CONTRACT.md §2, §3 and docs/05_SECURE_QUIZ.md §2:
- Chat lockout during active assessed quiz
- Quota enforcement per student daily limits
- Streaming SSE support when Accept: text/event-stream or stream=true
- Non-stream JSON fallback when stream=false
"""

from __future__ import annotations

import json
import logging
import uuid
from collections.abc import AsyncIterator
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth.dependencies import require_role
from core.auth.models import User
from core.chat.orchestrator import ChatOrchestrator
from core.chat.schemas import (
    ChatMessageCreateRequest,
    ChatMessageResponse,
    ChatSessionCreateRequest,
    ChatSessionDetailResponse,
    ChatSessionResponse,
)
from core.chat.service import ChatService
from core.common.database import get_db_session

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/chat", tags=["Chat"])

DEMO_BUDDY_MESSAGE = (
    "Login to use Buddy. / বাডি ব্যবহার করতে লগইন করো। "
    "Demo mode can explore routine, practice, revision and notes."
)


async def assert_buddy_controls(db: AsyncSession, current_user: User, content: str = "") -> None:
    from core.chat.buddy_controls import exploit_reason, guard_message, load_controls

    controls = await load_controls(db)
    if not controls.get("buddy_enabled", True):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "BUDDY_DISABLED",
                "message": "Buddy is temporarily off. Notes, quiz and revision still work.",
            },
        )
    if getattr(current_user, "is_demo", False):
        msg = (
            DEMO_BUDDY_MESSAGE
            if controls.get("login_reminder_enabled", True)
            else "Buddy is unavailable in demo mode."
        )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "DEMO_BUDDY_LOGIN_REQUIRED", "message": msg},
        )
    if content and controls.get("exploit_guard_enabled", True) and exploit_reason(content):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={
                "code": "EXPLOIT_GUARD",
                "message": guard_message(getattr(current_user, "preferred_language", None)),
            },
        )


def assert_buddy_allowed(current_user: User) -> None:
    """AI Buddy is for real accounts only; demo login cannot spend AI.

    Enforced server-side on session creation and message send (stream
    and JSON, before cache/idempotency), so no demo path reaches a
    paid DeepSeek call. Other demo features are unaffected.
    """
    if getattr(current_user, "is_demo", False):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "DEMO_BUDDY_LOGIN_REQUIRED", "message": DEMO_BUDDY_MESSAGE},
        )


@router.post(
    "/sessions",
    response_model=ChatSessionResponse,
    status_code=status.HTTP_201_CREATED,
    summary="Create a new chat session",
)
async def create_chat_session(
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    payload: ChatSessionCreateRequest | None = None,
) -> ChatSessionResponse:
    """Create a new chat session (locked during active assessed quiz or pending deletion)."""
    await assert_buddy_controls(db, current_user)
    if current_user.status == "pending_deletion":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ACCOUNT_PENDING_DELETION",
                "message": (
                    "Account is pending deletion. "
                    "Chat processing is suspended during the grace period."
                ),
            },
        )
    if not current_user.has_parental_consent:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "CONSENT_WITHDRAWN",
                "message": (
                    "Parental consent is required to process minor student data. "
                    "Processing is suspended."
                ),
            },
        )
    orchestrator = ChatOrchestrator(db)
    await orchestrator.assert_no_active_assessed_quiz(current_user.id)

    chat_service = ChatService(db)
    title = payload.title if payload and payload.title else "New Conversation"
    subject = payload.subject if payload else None

    session = await chat_service.get_or_create_session(
        student_id=current_user.id,
        title=title,
        subject=subject,
    )
    return ChatSessionResponse.model_validate(session)


@router.get(
    "/sessions",
    response_model=list[ChatSessionResponse],
    status_code=status.HTTP_200_OK,
    summary="List active chat sessions for the current student",
)
async def list_chat_sessions(
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    limit: Annotated[int, Query(ge=1, le=50)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> list[ChatSessionResponse]:
    """List chat sessions owned by current student."""
    chat_service = ChatService(db)
    sessions = await chat_service.list_sessions(
        student_id=current_user.id,
        limit=limit,
        offset=offset,
    )
    return [ChatSessionResponse.model_validate(s) for s in sessions]


@router.get(
    "/sessions/{session_id}",
    response_model=ChatSessionDetailResponse,
    status_code=status.HTTP_200_OK,
    summary="Get chat session details and message history",
)
async def get_chat_session(
    session_id: uuid.UUID,
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> ChatSessionDetailResponse:
    """Fetch session history with messages and citations (verifying ownership)."""
    chat_service = ChatService(db)
    session = await chat_service.get_session(
        session_id=session_id,
        student_id=current_user.id,
    )
    return ChatSessionDetailResponse.model_validate(session)


@router.post(
    "/sessions/{session_id}/messages",
    status_code=status.HTTP_200_OK,
    summary="Send a message to the AI tutor",
)
async def send_chat_message(
    session_id: uuid.UUID,
    payload: ChatMessageCreateRequest,
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    request: Request,
    accept: Annotated[str | None, Header()] = None,
    idempotency_key: Annotated[str | None, Header(alias="Idempotency-Key")] = None,
) -> Any:
    """Send message to AI tutor with idempotency protection.

    Returns:
        - SSE StreamingResponse when Accept: text/event-stream or payload.stream == True
        - ChatMessageResponse JSON when payload.stream == False and Accept != text/event-stream
    """
    await assert_buddy_controls(db, current_user, payload.content)
    if current_user.status == "pending_deletion":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "ACCOUNT_PENDING_DELETION",
                "message": (
                    "Account is pending deletion. "
                    "Chat processing is suspended during the grace period."
                ),
            },
        )
    if not current_user.has_parental_consent:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "CONSENT_WITHDRAWN",
                "message": (
                    "Parental consent is required to process minor student data. "
                    "Processing is suspended."
                ),
            },
        )
    orchestrator = ChatOrchestrator(db)

    # Determine streaming vs JSON fallback
    wants_sse = (accept is not None and "text/event-stream" in accept) or payload.stream

    # Check for idempotent retry: if already processed, return cached turn
    # without double-spending student message quota
    eff_key = idempotency_key or payload.client_turn_id
    if eff_key:
        cached = await orchestrator.get_cached_turn(current_user.id, session_id, eff_key)
        if cached:
            if wants_sse:

                async def cached_stream() -> AsyncIterator[str]:
                    if cached.get("meta"):
                        yield f"event: meta\ndata: {json.dumps(cached['meta'])}\n\n"
                    if cached.get("content"):
                        delta_json = json.dumps({"delta": cached["content"]})
                        yield f"event: token\ndata: {delta_json}\n\n"
                    for cit in cached.get("citations", []):
                        yield f"event: citation\ndata: {json.dumps(cit)}\n\n"
                    if cached.get("done"):
                        yield f"event: done\ndata: {json.dumps(cached['done'])}\n\n"

                return StreamingResponse(
                    cached_stream(),
                    media_type="text/event-stream",
                    headers={
                        "Cache-Control": "no-cache",
                        "Connection": "keep-alive",
                    },
                )
            if "response" in cached:
                return ChatMessageResponse(**cached["response"])

    # Active Quiz Lockout Check and Quota Check MUST run before stream opens
    # to return real HTTP 403 and 429 status codes
    await orchestrator.assert_no_active_assessed_quiz(current_user.id)
    await orchestrator.check_quota(current_user.id)

    # Resolve student profile to enforce class_level, medium, and subject scoping.
    # Class source order (user bug 2026-12-25: set Class 9-10 in setup,
    # Buddy still answered Class 8): the study-loop setup the student
    # just saved wins, then the user row, then the family profile.
    # Reading only StudentProfile left Buddy on the stale register-time
    # class whenever setup updated the other two stores.
    student_profile = None
    try:
        from core.families.models import StudentProfile

        stmt = select(StudentProfile).where(StudentProfile.user_id == current_user.id)
        res = await db.execute(stmt)
        prof = res.scalar_one_or_none()
        loop_class = None
        loop_group = None
        try:
            from core.revision.personalization import load_state

            _state = await load_state(db, current_user.id)
            if _state:
                loop_class = _state.get("class_level")
                loop_group = _state.get("group")
        except Exception:
            await db.rollback()
        effective_class = (
            loop_class
            or getattr(current_user, "class_level", None)
            or (prof.class_level if prof else None)
        )
        if prof or effective_class:
            student_profile = {
                "class_level": effective_class,
                "medium": prof.medium if prof else "bn",
                "group": loop_group or (prof.group if prof else None),
            }
    except Exception as exc:
        logger.warning("Error fetching student profile for chat turn: %s", exc)
        # Un-poison the transaction or the next query 503s with
        # PendingRollbackError.
        await db.rollback()

    if wants_sse:
        # Pre-stream checks were reads: end the transaction so the
        # pooled Neon connection is not pinned while this request
        # waits in the chat queue (pool starvation under bursts).
        # Commit, not rollback: rollback expires every loaded ORM
        # object (current_user included) and any later attribute
        # access raises MissingGreenlet/SQLAlchemyError -> 503.
        # expire_on_commit=False keeps loaded objects usable.
        try:
            await db.commit()
        except Exception:
            await db.rollback()
        generator = orchestrator.stream_chat_turn(
            student_id=current_user.id,
            session_id=session_id,
            payload=payload,
            request=request,
            student_profile=student_profile,
            idempotency_key=eff_key,
        )
        return StreamingResponse(
            generator,
            media_type="text/event-stream",
            headers={
                "Cache-Control": "no-cache",
                "Connection": "keep-alive",
                "X-Accel-Buffering": "no",
            },
        )

    # Non-streaming JSON fallback
    return await orchestrator.handle_message_json(
        student_id=current_user.id,
        session_id=session_id,
        payload=payload,
        student_profile=student_profile,
        idempotency_key=eff_key,
    )


@router.get("/heading-index/meta", summary="Textbook heading/definition index coverage")
async def heading_index_meta(
    current_user: Annotated[User, Depends(require_role("student"))],
) -> dict[str, Any]:
    from core.chat.concept_index import index_meta

    return index_meta()


@router.get("/heading-index/search", summary="Find which book/chapter/page covers a topic")
async def heading_index_search(
    current_user: Annotated[User, Depends(require_role("student"))],
    q: Annotated[str, Query(min_length=2, max_length=200)],
    class_level: Annotated[int | None, Query(ge=6, le=10)] = None,
    subject: Annotated[str | None, Query(max_length=40)] = None,
    limit: Annotated[int, Query(ge=1, le=10)] = 5,
) -> dict[str, Any]:
    from core.chat.concept_index import search_headings

    return {"query": q, "matches": search_headings(q, class_level, subject, limit)}


@router.get("/video-hints/meta", summary="Video-derived teaching hints coverage")
async def video_hints_meta(
    current_user: Annotated[User, Depends(require_role("student"))],
) -> dict[str, Any]:
    from core.chat.video_hints import meta

    return meta()


@router.get("/video-hints/search", summary="Teaching hints for a topic")
async def video_hints_search(
    current_user: Annotated[User, Depends(require_role("student"))],
    q: Annotated[str, Query(min_length=2, max_length=200)],
    class_level: Annotated[int | None, Query(ge=6, le=13)] = None,
    subject: Annotated[str | None, Query(max_length=40)] = None,
    limit: Annotated[int, Query(ge=1, le=10)] = 5,
) -> dict[str, Any]:
    from core.chat.video_hints import search_video_hints

    return {"query": q, "matches": search_video_hints(q, class_level, subject, limit)}
