"""API Gateway routing and forwarder to Core Service.

Defines client-facing endpoints according to docs/04_API_CONTRACT.md, enforces rate limiting,
and routes requests downstream to the Core Service via internal service client.
"""

from __future__ import annotations

import hashlib
import logging
import uuid
from typing import Any

import httpx
from fastapi import APIRouter, Header, Request, Response, status
from fastapi.responses import JSONResponse, StreamingResponse

from core.auth.router import (
    AuthExchangeRequest,
    GoogleAuthRequest,
    ReauthenticateRequest,
    ReauthenticateResponse,
    RefreshTokenRequest,
    TokenResponse,
    UserResponse,
)
from core.auth.tokens import decode_access_jwt, hash_link_code
from core.chat.schemas import (
    ChatMessageCreateRequest,
    ChatSessionCreateRequest,
    ChatSessionDetailResponse,
    ChatSessionResponse,
)
from core.common.config import settings
from core.common.logging import request_id_ctx
from core.common.rate_limit import RateLimiter, build_rate_limit_key, get_trusted_client_ip
from core.curriculum.schemas import (
    BookListResponse,
    BookSummary,
    ChapterDetailResponse,
    ChapterListResponse,
)
from core.devices.router import (
    DeviceResponse,
    RegisterDeviceRequest,
    UpdateDeviceRequest,
)
from core.families.router import (
    AddChildRequest,
    AddChildResponse,
    CreateFamilyRequest,
    FamilyResponse,
    LinkedStudentResponse,
    RedeemLinkRequest,
    RedeemLinkResponse,
)
from core.planner.schemas import (
    AiSuggestionResponse,
    DailyMinutesResponse,
    PlanResponse,
    StudentChangeRequestInput,
    StudentChangeRequestResponse,
    StudentStudySettingsResponse,
    StudySetupResponse,
    TaskResponse,
    TodayHomePayloadResponse,
    UpdateDailyMinutesRequest,
    UpdateStudentStudySettingsRequest,
    UpdateTaskStatusRequest,
    UpsertStudySetupRequest,
)
from core.privacy.schemas import (
    ConsentVersionDetailResponse,
    WithdrawConsentResponse,
)
from core.quiz.schemas import (
    AllowAttemptRequest,
    AnswerItemRequest,
    AnswerItemResponse,
    AttemptEventRequest,
    AttemptEventResponse,
    AttemptReviewResponse,
    CreateAttemptRequest,
    CreateAttemptResponse,
    StartAttemptRequest,
    StartAttemptResponse,
    SubmitAttemptResponse,
)
from core.reviews.router import FlagTopicRequest, ReviewSubmissionRequest
from gateway.client import core_client

router = APIRouter(prefix="/v1")
logger = logging.getLogger(__name__)

_HOP_BY_HOP = {
    "content-length",
    "content-encoding",
    "transfer-encoding",
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "upgrade",
}


async def forward_to_core(
    request: Request,
    json_body: Any = None,
    timeout: float = 60.0,
    retries: int = 0,
) -> Response:
    """Forward incoming Gateway request to Core service and relay response.

    Core->Neon round trips are ~0.85s each in production, so multi-query
    endpoints (quiz submit/review) legitimately take >10s; the old 10s
    client timeout turned a successfully graded submit into a gateway
    500 (GATEWAY_INTERNAL_ERROR) and blocked the UI. Transport failures
    now return a retryable 503 instead of an unhandled 500, and callers
    may pass retries for idempotent endpoints (submit is idempotent in
    core: a second submit returns the stored result).
    """
    headers = dict(request.headers)
    headers.pop("host", None)
    headers.pop("x-internal-service-token", None)
    headers.pop("X-Internal-Service-Token", None)
    headers.pop("content-length", None)

    if json_body is None and request.method in {"POST", "PUT", "PATCH"}:
        try:
            json_body = await request.json()
        except Exception:
            json_body = None

    core_res = None
    for attempt in range(retries + 1):
        try:
            core_res = await core_client.request(
                method=request.method,
                path=request.url.path,
                params=dict(request.query_params),
                json_data=json_body,
                headers=headers,
                timeout=timeout,
            )
            break
        except (httpx.TimeoutException, httpx.TransportError) as exc:
            logger.warning(
                "gateway->core %s %s failed (%s, attempt %d/%d)",
                request.method,
                request.url.path,
                type(exc).__name__,
                attempt + 1,
                retries + 1,
            )
            if attempt >= retries:
                return JSONResponse(
                    status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                    headers={"Retry-After": "2"},
                    content={
                        "error": {
                            "code": "CORE_UNAVAILABLE_RETRYABLE",
                            "message": "সার্ভারে সাময়িক সমস্যা হয়েছে। অনুগ্রহ করে আবার চেষ্টা করুন।",
                            "retryable": True,
                            "request_id": request_id_ctx.get() or "",
                        }
                    },
                )
    if core_res is None:
        raise RuntimeError("core response missing")
    response_headers = {k: v for k, v in core_res.headers.items() if k.lower() not in _HOP_BY_HOP}

    return Response(
        content=core_res.content,
        status_code=core_res.status_code,
        headers=response_headers,
        media_type=core_res.headers.get("content-type", "application/json"),
    )


async def forward_stream_to_core(request: Request, json_body: Any = None) -> Response:
    """Forward incoming streaming Gateway request to Core and stream chunks in real-time."""
    headers = dict(request.headers)
    headers.pop("host", None)
    headers.pop("x-internal-service-token", None)
    headers.pop("X-Internal-Service-Token", None)
    headers.pop("content-length", None)

    if json_body is None and request.method in {"POST", "PUT", "PATCH"}:
        try:
            json_body = await request.json()
        except Exception:
            json_body = None

    status_code, resp_headers, stream_gen = await core_client.stream_request(
        method=request.method,
        path=request.url.path,
        params=dict(request.query_params),
        json_data=json_body,
        headers=headers,
    )

    clean_headers = {
        k: v
        for k, v in resp_headers.items()
        if k.lower() not in {"content-length", "content-encoding", "transfer-encoding"}
    }

    return StreamingResponse(
        stream_gen,
        status_code=status_code,
        headers=clean_headers,
        media_type=resp_headers.get("content-type", "text/event-stream"),
    )


def _get_client_rate_key(request: Request, prefix: str) -> str:
    trusted_ip = get_trusted_client_ip(request)
    return f"rl:{prefix}:ip:{trusted_ip}"


# -------------------------------------------------------------------------
# Voice (Piper TTS + capabilities; STT is browser Web Speech by default)
# -------------------------------------------------------------------------
@router.get("/voice/capabilities", tags=["Voice"])
async def voice_capabilities_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.post("/voice/speak", tags=["Voice"])
async def voice_speak_gateway(request: Request) -> Response:
    # Piper first-load + synthesis can take a few seconds; allow 30s.
    headers = {
        k: v
        for k, v in request.headers.items()
        if k.lower() not in {"host", "content-length", "x-internal-service-token"}
    }
    body = await request.body()
    core_res = await core_client.request(
        method="POST", path=request.url.path, content=body, headers=headers, timeout=30.0
    )
    return Response(
        content=core_res.content,
        status_code=core_res.status_code,
        media_type=core_res.headers.get("content-type", "audio/wav"),
        headers={"Cache-Control": "no-store"},
    )


@router.post("/voice/transcribe", tags=["Voice"])
async def voice_transcribe_gateway(request: Request) -> Response:
    headers = {
        k: v
        for k, v in request.headers.items()
        if k.lower() not in {"host", "content-length", "x-internal-service-token"}
    }
    body = await request.body()
    core_res = await core_client.request(
        method="POST", path=request.url.path, content=body, headers=headers, timeout=60.0
    )
    return Response(
        content=core_res.content,
        status_code=core_res.status_code,
        media_type=core_res.headers.get("content-type", "application/json"),
    )


# -------------------------------------------------------------------------
# Client & Config
# -------------------------------------------------------------------------
@router.get("/client/config", tags=["Client & Config"])
async def get_client_config(
    x_client_platform: str = Header(default="android", alias="X-Client-Platform"),
    x_client_form_factor: str = Header(default="phone", alias="X-Client-Form-Factor"),
    x_app_version: str = Header(default="1.0.0", alias="X-App-Version"),
) -> dict[str, Any]:
    """Dynamic client configuration endpoint per docs/04_API_CONTRACT.md §1 & §5.

    Returns server-driven settings, minimum version thresholds, active feature flags,
    and quiz security modes allowed per platform without code branching.
    Aligned with docs/05_SECURE_QUIZ.md §3 ('assessed' on mobile, 'practice_only' on web).
    """
    platform = x_client_platform.lower()
    form_factor = x_client_form_factor.lower()

    if platform in ("android", "ios"):
        quiz_security_mode = "assessed"
    else:
        quiz_security_mode = "practice_only"

    return {
        "min_supported_version": "1.0.0",
        "force_update": False,
        "feature_flags": {
            "teacher_reviews": False,  # Beta flag: teacher features flagged off per architecture
            "broad_questions_ai_assist": True,
            "bangla_voice_input": False,
            "rag_chat": settings.FEATURE_RAG_CHAT_ENABLED,
            "progress_mastery": settings.FEATURE_PROGRESS_MASTERY_ENABLED,
            "spaced_revision": settings.FEATURE_SPACED_REVISION_ENABLED,
            "android_client": settings.FEATURE_ANDROID_APP,
        },
        "entitlements": {
            "daily_chat_quota": 50,
            "max_active_subjects": 5,
        },
        "quiz_security": {
            "allowed_mode": quiz_security_mode,
            "flag_secure": (platform == "android"),
            "heartbeat_interval_seconds": 15,
        },
        "polling_intervals": {
            "plan_poll_seconds": 300,
            "notifications_poll_seconds": 60,
        },
        "layout_hints": {
            "dashboard_cards_order": ["today_tasks", "spaced_revision", "streak", "exam_countdown"],
            "image_size_class": "lg" if form_factor in ("tablet", "desktop") else "md",
        },
        "observance_catalog": [
            {"key": "eid_ul_fitr", "name_bn": "ঈদুল ফিতর", "name_en": "Eid-ul-Fitr"},
            {"key": "eid_ul_adha", "name_bn": "ঈদুল আযহা", "name_en": "Eid-ul-Adha"},
            {"key": "durga_puja", "name_bn": "দুর্গাপূজা", "name_en": "Durga Puja"},
            {"key": "christmas", "name_bn": "বড়দিন", "name_en": "Christmas"},
            {"key": "buddha_purnima", "name_bn": "বুদ্ধ পূর্ণিমা", "name_en": "Buddha Purnima"},
            {"key": "shab_e_barat", "name_bn": "শবে বরাত", "name_en": "Shab-e-Barat"},
            {"key": "shab_e_qadr", "name_bn": "শবে কদর", "name_en": "Shab-e-Qadr"},
            {"key": "pohela_boishakh", "name_bn": "পহেলা বৈশাখ", "name_en": "Pohela Boishakh"},
            {"key": "ashura", "name_bn": "আশুরা", "name_en": "Ashura"},
            {"key": "saraswati_puja", "name_bn": "সরস্বতী পূজা", "name_en": "Saraswati Puja"},
        ],
        "planner_config": {
            "weekly_off_days": ["fri", "sat"],
            "class_band_limits": {
                "6-8": {
                    "min_daily_minutes": 0,
                    "max_daily_minutes": 600,
                    "recommended_daily_minutes": 90,
                    "recommended_minutes": {
                        "school_day": 90,
                        "holiday": 150,
                    },
                    "max_block_minutes": 90,
                    "latest_end_time": "22:00",
                },
                "9-10": {
                    "min_daily_minutes": 0,
                    "max_daily_minutes": 600,
                    "recommended_daily_minutes": 150,
                    "recommended_minutes": {
                        "school_day": 150,
                        "holiday": 240,
                    },
                    "max_block_minutes": 90,
                    "latest_end_time": "22:00",
                },
                "11-12": {
                    "min_daily_minutes": 0,
                    "max_daily_minutes": 600,
                    "recommended_daily_minutes": 210,
                    "recommended_minutes": {
                        "school_day": 210,
                        "holiday": 300,
                    },
                    "max_block_minutes": 90,
                    "latest_end_time": "22:00",
                },
            },
            "hard_limits": {
                "school_day": 360,
                "holiday": 600,
            },
            "default_parameters": {
                "study_share": 0.65,
                "revision_share": 0.25,
                "homework_quiz_share": 0.10,
                "max_consecutive_days_per_subject": 2,
                "min_subject_daily_share": 0.10,
            },
        },
    }


# -------------------------------------------------------------------------
# Auth & Identity
# -------------------------------------------------------------------------
@router.post("/auth/reauthenticate", response_model=ReauthenticateResponse, tags=["Auth"])
async def reauthenticate_auth_token(payload: ReauthenticateRequest, request: Request) -> Response:
    """Dedicated re-authentication endpoint requiring fresh provider sign-in with recent auth_time.

    Strictly rate limited to prevent brute force; fails closed/strict on Redis outage.
    """
    trusted_ip = get_trusted_client_ip(request)
    ip_key = f"rl:reauth:ip:{trusted_ip}"
    allowed, retry_after = await RateLimiter.check_rate_limit(
        ip_key, max_requests=5, window_seconds=60
    )
    if not allowed:
        req_id = request_id_ctx.get() or ""
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(retry_after)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Too many re-authentication attempts. Please try again later.",
                    "request_id": req_id,
                }
            },
        )
    return await forward_to_core(request)


@router.post("/auth/exchange", response_model=TokenResponse, tags=["Auth"])
async def exchange_auth_token(payload: AuthExchangeRequest, request: Request) -> Response:
    """Exchange third-party provider credential for ThinkBuddy session tokens.

    Strictly rate limited to prevent credential guessing, keyed primarily on server-trusted IP.
    """
    trusted_ip = get_trusted_client_ip(request)
    ip_key = f"rl:auth_exchange:ip:{trusted_ip}"
    allowed, retry_after = await RateLimiter.check_rate_limit(
        ip_key, max_requests=10, window_seconds=60
    )
    if not allowed:
        req_id = request_id_ctx.get() or ""
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(retry_after)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Too many authentication attempts. Please try again later.",
                    "request_id": req_id,
                }
            },
        )
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post("/auth/google", response_model=TokenResponse, tags=["Auth"])
async def exchange_google_token(payload: GoogleAuthRequest, request: Request) -> Response:
    """Exchange Google OAuth2 ID token credential for ThinkBuddy session tokens."""
    trusted_ip = get_trusted_client_ip(request)
    ip_key = f"rl:auth_google:ip:{trusted_ip}"
    allowed, retry_after = await RateLimiter.check_rate_limit(
        ip_key, max_requests=10, window_seconds=60
    )
    if not allowed:
        req_id = request_id_ctx.get() or ""
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(retry_after)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Too many authentication attempts. Please try again later.",
                    "request_id": req_id,
                }
            },
        )
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post("/auth/refresh", response_model=TokenResponse, tags=["Auth"])
async def refresh_auth_token(payload: RefreshTokenRequest, request: Request) -> Response:
    """Rotate refresh token and issue a new access token (generous NAT-aware limit)."""
    limited = await _auth_rate_limit(request, "refresh", 600, 600)
    if limited is not None:
        return limited
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post("/auth/logout", tags=["Auth"])
async def logout(payload: RefreshTokenRequest, request: Request) -> Response:
    """Revoke refresh token session."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


async def _auth_rate_limit(
    request: Request,
    action: str,
    max_requests: int,
    window_seconds: int,
    identifier: str | None = None,
) -> JSONResponse | None:
    """Per-IP (and optional hashed-identifier) fixed-window limit for auth routes.

    NAT-aware ceilings: a school/judging hall shares one IP, so limits are
    paired with the hashed email where available and stay generous per IP.
    Returns a 429 response when exceeded, else None.
    """
    trusted_ip = get_trusted_client_ip(request)
    checks = [(f"rl:auth_{action}:ip:{trusted_ip}", max_requests, window_seconds)]
    if identifier:
        digest = hashlib.sha256(identifier.strip().lower().encode()).hexdigest()[:24]
        checks.append((f"rl:auth_{action}:id:{digest}", max(5, max_requests // 3), window_seconds))
    for key, limit, window in checks:
        allowed, retry_after = await RateLimiter.check_rate_limit(
            key, max_requests=limit, window_seconds=window
        )
        if not allowed:
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(retry_after)},
                content={
                    "error": {
                        "code": "RATE_LIMIT_EXCEEDED",
                        "message": "Too many attempts. Please try again later.",
                        "request_id": request_id_ctx.get() or "",
                    }
                },
            )
    return None


@router.post("/auth/register", tags=["Auth"])
async def register_with_email(request: Request) -> Response:
    """Register a new user with email and password (rate limited)."""
    body = await request.json()
    limited = await _auth_rate_limit(
        request, "register", 60, 3600, str(body.get("email") or "") or None
    )
    if limited is not None:
        return limited
    return await forward_to_core(request, json_body=body)


@router.post("/auth/login", tags=["Auth"])
async def login_with_email(request: Request) -> Response:
    """Authenticate with email and password (rate limited; core also locks per account)."""
    body = await request.json()
    limited = await _auth_rate_limit(
        request, "login", 90, 300, str(body.get("email") or "") or None
    )
    if limited is not None:
        return limited
    return await forward_to_core(request, json_body=body)


@router.post("/auth/password/change", tags=["Auth"])
async def change_password(request: Request) -> Response:
    """Change or set user password (rate limited current-password guesses)."""
    limited = await _auth_rate_limit(request, "password_change", 30, 600)
    if limited is not None:
        return limited
    body = await request.json()
    return await forward_to_core(request, json_body=body)


@router.post("/auth/password/reset-request", tags=["Auth"])
async def request_password_reset(request: Request) -> Response:
    """Request a password reset email (rate limited against email bombing)."""
    body = await request.json()
    limited = await _auth_rate_limit(
        request, "reset_request", 30, 3600, str(body.get("email") or "") or None
    )
    if limited is not None:
        return limited
    return await forward_to_core(request, json_body=body)


@router.post("/auth/password/reset-confirm", tags=["Auth"])
async def confirm_password_reset(request: Request) -> Response:
    """Confirm a password reset token (rate limited)."""
    limited = await _auth_rate_limit(request, "reset_confirm", 30, 600)
    if limited is not None:
        return limited
    body = await request.json()
    return await forward_to_core(request, json_body=body)


@router.post("/auth/onboarding", response_model=UserResponse, tags=["Auth"])
async def save_onboarding(request: Request) -> Response:
    """Save onboarding class, medium, exam type, and Bangla consent toggles."""
    body = await request.json()
    return await forward_to_core(request, json_body=body)


@router.post("/auth/demo", response_model=TokenResponse, tags=["Auth"])
async def demo_login(request: Request) -> Response:
    """Env-gated demo login; 300/10m per IP so a judging hall on one NAT works."""
    trusted_ip = get_trusted_client_ip(request)
    ip_key = f"rl:auth_demo:ip:{trusted_ip}"
    allowed, retry_after = await RateLimiter.check_rate_limit(
        ip_key, max_requests=300, window_seconds=600
    )
    if not allowed:
        req_id = request_id_ctx.get() or ""
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(retry_after)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Too many demo login attempts. Please try again later.",
                    "request_id": req_id,
                }
            },
        )
    body = await request.json()
    return await forward_to_core(request, json_body=body)


@router.get("/me", response_model=UserResponse, tags=["Auth"])
async def get_me(request: Request) -> Response:
    """Return profile of currently authenticated user."""
    return await forward_to_core(request)


# -------------------------------------------------------------------------
# Families & Linking
# -------------------------------------------------------------------------
@router.post(
    "/families",
    response_model=FamilyResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Families"],
)
async def create_family(payload: CreateFamilyRequest, request: Request) -> Response:
    """Parent creates a new family unit."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post(
    "/families/{family_id}/students",
    response_model=AddChildResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Families"],
)
async def add_child(family_id: uuid.UUID, payload: AddChildRequest, request: Request) -> Response:
    """Parent adds child profile and generates expiring link code."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post("/links/redeem", response_model=RedeemLinkResponse, tags=["Families"])
async def redeem_link_code(payload: RedeemLinkRequest, request: Request) -> Response:
    """Student redeems link code to establish family connection.

    Enforces multi-layer rate limits keyed on server-trusted values:
    1. Per trusted IP: rl:link_redeem:ip:{trusted_ip}
    2. Per target link code: rl:link_redeem:target:{code_hash}
    3. Global ceiling for link-redemption failures: rl:link_redeem:global_failures
    4. Client-supplied device ID as extra layer: rl:link_redeem:device:{trusted_ip}:{device_id}
    """
    trusted_ip = get_trusted_client_ip(request)
    ip_key = f"rl:link_redeem:ip:{trusted_ip}"

    target_code = payload.link_code.strip().upper()
    code_hash = hash_link_code(target_code)
    target_key = f"rl:link_redeem:target:{code_hash}"

    device_id = request.headers.get("x-device-id", "")
    device_key = f"rl:link_redeem:device:{trusted_ip}:{device_id}" if device_id else None
    global_failures_key = "rl:link_redeem:global_failures"

    # 1. Server-trusted IP rate limit & lockout check
    allowed_ip, retry_ip = await RateLimiter.check_rate_limit(
        ip_key, max_requests=5, window_seconds=60
    )
    if not allowed_ip:
        req_id = request_id_ctx.get() or ""
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(retry_ip)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": (
                        "Too many link redemption attempts from this IP. Please try again later."
                    ),
                    "request_id": req_id,
                }
            },
        )

    # 2. Server-trusted target link code rate limit
    allowed_target, retry_target = await RateLimiter.check_rate_limit(
        target_key, max_requests=5, window_seconds=600
    )
    if not allowed_target:
        req_id = request_id_ctx.get() or ""
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(retry_target)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Too many attempts for this link code. Please try again later.",
                    "request_id": req_id,
                }
            },
        )

    # 3. Client device limit (extra layer only)
    if device_key:
        allowed_dev, retry_dev = await RateLimiter.check_rate_limit(
            device_key, max_requests=5, window_seconds=60
        )
        if not allowed_dev:
            req_id = request_id_ctx.get() or ""
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(retry_dev)},
                content={
                    "error": {
                        "code": "RATE_LIMIT_EXCEEDED",
                        "message": "Too many link redemption attempts from this device.",
                        "request_id": req_id,
                    }
                },
            )

    res = await forward_to_core(request, json_body=payload.model_dump(mode="json"))
    if res.status_code >= 400:
        # 1. Server-trusted IP failure tracking & 15-min lockout
        is_locked, lockout_seconds = await RateLimiter.record_failure(ip_key)
        # 2. Target code failure tracking
        await RateLimiter.record_failure(target_key)
        # 3. Global failure ceiling
        global_count = await RateLimiter.increment_counter(global_failures_key, window_seconds=60)
        # 4. Device failure tracking (extra layer)
        if device_key:
            await RateLimiter.record_failure(device_key)

        if is_locked:
            req_id = request_id_ctx.get() or ""
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(lockout_seconds)},
                content={
                    "error": {
                        "code": "LOCKED_OUT",
                        "message": (
                            "Repeated failed link redemption attempts. "
                            "15-minute security lockout active."
                        ),
                        "request_id": req_id,
                    }
                },
            )
        if global_count > 100:
            req_id = request_id_ctx.get() or ""
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": "60"},
                content={
                    "error": {
                        "code": "GLOBAL_RATE_LIMIT_EXCEEDED",
                        "message": (
                            "Global link redemption threshold exceeded. Please try again later."
                        ),
                        "request_id": req_id,
                    }
                },
            )
    else:
        await RateLimiter.record_success(ip_key)
        await RateLimiter.record_success(target_key)
        if device_key:
            await RateLimiter.record_success(device_key)

    return res


@router.post("/links/{link_id}/revoke", tags=["Families"])
async def revoke_link(link_id: uuid.UUID, request: Request) -> Response:
    """Parent revokes student link, immediately cutting off access."""
    return await forward_to_core(request)


@router.get("/parents/me/students", response_model=list[LinkedStudentResponse], tags=["Families"])
async def list_parent_students(request: Request) -> Response:
    """List all active linked children for authenticated parent."""
    return await forward_to_core(request)


@router.get("/students/{student_id}", tags=["Families"])
async def get_student_details(student_id: uuid.UUID, request: Request) -> Response:
    """Fetch student profile; requires ownership (student or linked parent)."""
    return await forward_to_core(request)


# -------------------------------------------------------------------------
# Devices
# -------------------------------------------------------------------------
@router.post(
    "/devices", response_model=DeviceResponse, status_code=status.HTTP_201_CREATED, tags=["Devices"]
)
async def register_device(payload: RegisterDeviceRequest, request: Request) -> Response:
    """Register or refresh client device registration."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.patch("/devices/{device_id}", response_model=DeviceResponse, tags=["Devices"])
async def update_device(
    device_id: uuid.UUID, payload: UpdateDeviceRequest, request: Request
) -> Response:
    """Update device push token or app version."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


# -------------------------------------------------------------------------
# Curriculum & Textbooks
# -------------------------------------------------------------------------
@router.get("/books", response_model=BookListResponse, tags=["Curriculum"])
async def list_books(request: Request) -> Response:
    """Retrieve list of curriculum textbooks."""
    return await forward_to_core(request)


@router.get("/curriculum/subjects", tags=["Curriculum"])
async def get_curriculum_subjects(request: Request) -> Response:
    """Retrieve NCTB curriculum subject catalog with chapter and difficulty metadata."""
    return await forward_to_core(request)


@router.post("/planner/calculate-allocation", tags=["Planner"])
async def calculate_planner_allocation(request: Request) -> Response:
    """Calculate balanced study and revision dataset preview."""
    return await forward_to_core(request)


@router.post("/planner/ai-review-and-plan", tags=["Planner"])
async def ai_review_and_plan_gateway(request: Request) -> Response:
    """Review student study setup with LLM, parse natural text, and generate balanced plan."""
    return await forward_to_core(request)


@router.post("/students/onboarding", tags=["Planner"])
async def submit_student_onboarding(request: Request) -> Response:
    """Submit student self-onboarding: configure syllabus, exams, study budget, weak/focus subjects."""
    return await forward_to_core(request)


@router.get("/books/{book_id}", response_model=BookSummary, tags=["Curriculum"])
async def get_book(book_id: uuid.UUID, request: Request) -> Response:
    """Get metadata for a specific curriculum textbook."""
    return await forward_to_core(request)


@router.get("/books/{book_id}/chapters", response_model=ChapterListResponse, tags=["Curriculum"])
async def get_book_chapters(book_id: uuid.UUID, request: Request) -> Response:
    """Get ordered list of chapters for a given curriculum textbook."""
    return await forward_to_core(request)


@router.get("/chapters/{chapter_id}", response_model=ChapterDetailResponse, tags=["Curriculum"])
async def get_chapter_detail(chapter_id: uuid.UUID, request: Request) -> Response:
    """Get detailed chapter information including educational concepts and chunk counts."""
    return await forward_to_core(request)


# -------------------------------------------------------------------------
# Planning & Study Setup
# -------------------------------------------------------------------------
@router.put(
    "/students/{student_id}/study-setups/{subject}",
    response_model=StudySetupResponse,
    tags=["Planning"],
)
async def upsert_study_setup(
    student_id: uuid.UUID,
    subject: str,
    payload: UpsertStudySetupRequest,
    request: Request,
) -> Response:
    """Parent configures syllabus, exam date, and chapter order for student."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.put(
    "/students/{student_id}/daily-minutes",
    response_model=DailyMinutesResponse,
    tags=["Planning"],
)
async def update_student_daily_minutes(
    student_id: uuid.UUID,
    payload: UpdateDailyMinutesRequest,
    request: Request,
) -> Response:
    """Parent updates student-level daily minutes budget."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post(
    "/students/{student_id}/study-setups/{subject}/change-requests",
    response_model=StudentChangeRequestResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Planning"],
)
async def submit_student_change_request(
    student_id: uuid.UUID,
    subject: str,
    payload: StudentChangeRequestInput,
    request: Request,
) -> Response:
    """Student submits proposed schedule adjustment to their study setup."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.put("/students/{student_id}/study-loop/setup", tags=["Study Loop"])
async def study_loop_setup(student_id: uuid.UUID, request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/students/{student_id}/study-loop", tags=["Study Loop"])
async def study_loop_get(student_id: uuid.UUID, request: Request) -> Response:
    return await forward_to_core(request)


@router.patch("/students/{student_id}/profile", tags=["Study Loop"])
async def student_profile_patch(student_id: uuid.UUID, request: Request) -> Response:
    """Profile edits (name/group/exam/focus). Was missing here, so every
    profile save 404'd at the gateway and silently vanished."""
    return await forward_to_core(request)


@router.post("/students/{student_id}/study-loop/attempts", tags=["Study Loop"])
async def study_loop_attempt(student_id: uuid.UUID, request: Request) -> Response:
    return await forward_to_core(request)


@router.post("/students/{student_id}/study-loop/studied", tags=["Study Loop"])
async def study_loop_studied(student_id: uuid.UUID, request: Request) -> Response:
    return await forward_to_core(request)


@router.post("/students/{student_id}/study-loop/nightly/run", tags=["Study Loop"])
async def study_loop_nightly_run(student_id: uuid.UUID, request: Request) -> Response:
    return await forward_to_core(request)


@router.get(
    "/students/{student_id}/plan",
    response_model=PlanResponse,
    tags=["Planning"],
)
async def get_student_plan(student_id: uuid.UUID, request: Request) -> Response:
    """Fetch active versioned study plan and daily tasks."""
    return await forward_to_core(request)


@router.get(
    "/students/{student_id}/today",
    response_model=TodayHomePayloadResponse,
    tags=["Planning"],
)
async def get_today_payload(student_id: uuid.UUID, request: Request) -> Response:
    """Home screen daily learning loop payload."""
    return await forward_to_core(request)


@router.patch(
    "/tasks/{task_id}",
    response_model=TaskResponse,
    tags=["Planning"],
)
async def update_task_status(
    task_id: uuid.UUID,
    payload: UpdateTaskStatusRequest,
    request: Request,
) -> Response:
    """Update task completion status (student only)."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.get(
    "/students/{student_id}/ai-suggestions",
    response_model=list[AiSuggestionResponse],
    tags=["Planning"],
)
async def list_ai_suggestions(student_id: uuid.UUID, request: Request) -> Response:
    """List pending AI planner priority suggestions for a student."""
    return await forward_to_core(request)


@router.post(
    "/students/{student_id}/ai-suggestions/{suggestion_id}/approve",
    tags=["Planning"],
)
async def approve_ai_suggestion(
    student_id: uuid.UUID,
    suggestion_id: uuid.UUID,
    request: Request,
) -> Response:
    """Parent approves an AI planner priority suggestion, updating settings and regenerating plan."""
    return await forward_to_core(request)


@router.post(
    "/students/{student_id}/ai-suggestions/{suggestion_id}/reject",
    tags=["Planning"],
)
async def reject_ai_suggestion(
    student_id: uuid.UUID,
    suggestion_id: uuid.UUID,
    request: Request,
) -> Response:
    """Parent rejects an AI planner suggestion."""
    return await forward_to_core(request)


# -------------------------------------------------------------------------
# Teacher Reviews (Feature Flagged Off in Beta)
# -------------------------------------------------------------------------
@router.get("/teacher/queue", tags=["Teacher Reviews (Feature Flagged)"])
async def get_teacher_queue(request: Request) -> Response:
    """Retrieve queue of broad submissions awaiting review."""
    return await forward_to_core(request)


@router.post(
    "/teacher/submissions/{submission_id}/review", tags=["Teacher Reviews (Feature Flagged)"]
)
async def submit_teacher_review(
    submission_id: uuid.UUID, payload: ReviewSubmissionRequest, request: Request
) -> Response:
    """Submit teacher evaluation and score."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post("/teacher/topics/flag", tags=["Teacher Reviews (Feature Flagged)"])
async def flag_teacher_topic(payload: FlagTopicRequest, request: Request) -> Response:
    """Flag a difficult topic to adjust adaptive revision weights."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


# -------------------------------------------------------------------------
# Study Settings (Planner v2 Dynamic Configuration Layer)
# -------------------------------------------------------------------------
@router.get(
    "/students/{student_id}/study-settings",
    response_model=StudentStudySettingsResponse,
    tags=["Planning"],
)
async def get_student_study_settings(student_id: uuid.UUID, request: Request) -> Response:
    """Get resolved study settings and admin limits for student."""
    return await forward_to_core(request)


@router.put(
    "/students/{student_id}/study-settings",
    response_model=StudentStudySettingsResponse,
    tags=["Planning"],
)
async def update_student_study_settings(
    student_id: uuid.UUID,
    payload: UpdateStudentStudySettingsRequest,
    request: Request,
) -> Response:
    """Parent updates student study settings."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post(
    "/students/{student_id}/study-settings/change-requests",
    response_model=StudentChangeRequestResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Planning"],
)
async def submit_student_settings_change_request(
    student_id: uuid.UUID,
    payload: StudentChangeRequestInput,
    request: Request,
) -> Response:
    """Student submits proposed adjustments to their study settings."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


# -------------------------------------------------------------------------
# Quiz Engine (docs/04_API_CONTRACT.md §2, docs/05_SECURE_QUIZ.md)
# -------------------------------------------------------------------------


def _get_authenticated_claims(request: Request) -> dict[str, Any]:
    auth_header = request.headers.get("Authorization")
    if auth_header and auth_header.startswith("Bearer "):
        token = auth_header.removeprefix("Bearer ").strip()
        try:
            return decode_access_jwt(token)
        except Exception:
            return {}
    return {}


def _get_authenticated_user_id(request: Request) -> str | None:
    return _get_authenticated_claims(request).get("sub")


@router.api_route(
    "/internal/{path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    include_in_schema=False,
)
@router.api_route(
    "/v1/internal/{path:path}",
    methods=["GET", "POST", "PUT", "PATCH", "DELETE"],
    include_in_schema=False,
)
async def block_gateway_internal_routes(path: str) -> Response:
    """Public gateway strictly refuses to proxy internal routes."""
    return JSONResponse(
        status_code=status.HTTP_404_NOT_FOUND,
        content={"error": {"code": "NOT_FOUND", "message": "Resource not found."}},
    )


@router.get("/hsc/meta", tags=["HSC Admission"])
async def hsc_meta_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/hsc/notes", tags=["HSC Admission"])
async def hsc_notes_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/hsc/notes/{note_id}", tags=["HSC Admission"])
async def hsc_note_gateway(note_id: str, request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/hsc/questions", tags=["HSC Admission"])
async def hsc_questions_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/written-questions", tags=["Quiz"])
async def written_questions_gateway(request: Request) -> Response:
    """Written question bank (subject/level/board filters) -> core."""
    return await forward_to_core(request, timeout=60.0, retries=1)


@router.get("/topic-questions", tags=["Quiz"])
async def topic_questions_gateway(request: Request) -> Response:
    """Post-study topic MCQ from the bank -> core."""
    return await forward_to_core(request, timeout=60.0, retries=1)


@router.post(
    "/students/{student_id}/quizzes",
    status_code=status.HTTP_201_CREATED,
    tags=["Quiz"],
)
async def create_student_quiz_gateway(student_id: uuid.UUID, request: Request) -> Response:
    """Create a new quiz session for student."""
    return await forward_to_core(request)


@router.post(
    "/quizzes/{quiz_id}/attempts/create",
    response_model=CreateAttemptResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Quiz"],
)
async def create_quiz_attempt_gateway(
    quiz_id: uuid.UUID,
    payload: CreateAttemptRequest,
    request: Request,
) -> Response:
    """Create a quiz attempt in 'created' state with short expiry for Play Integrity attestation."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post(
    "/quizzes/{quiz_id}/attempts",
    response_model=StartAttemptResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Quiz"],
)
async def start_quiz_attempt_gateway(
    quiz_id: uuid.UUID,
    payload: StartAttemptRequest,
    request: Request,
) -> Response:
    """Start a quiz attempt with dual user and IP rate limits."""
    client_ip = get_trusted_client_ip(request)
    device_id = payload.device_id or request.headers.get("X-Device-Id")
    user_id = _get_authenticated_user_id(request)

    # 1. User-level rate limit (5 requests / min per user)
    if user_id:
        user_rate_key = build_rate_limit_key("start_attempt_user", user_id)
        user_ok, user_retry = await RateLimiter.check_rate_limit(
            key=user_rate_key,
            max_requests=5,
            window_seconds=60,
        )
        if not user_ok:
            req_id = request_id_ctx.get() or ""
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(user_retry)},
                content={
                    "error": {
                        "code": "RATE_LIMIT_EXCEEDED",
                        "message": "Too many quiz attempt requests for this user account. Please wait.",
                        "request_id": req_id,
                    }
                },
            )

    # 2. IP-level ceiling (25 requests / min per IP)
    ip_rate_key = build_rate_limit_key("start_attempt_ip", client_ip, device_id)
    ip_ok, ip_retry = await RateLimiter.check_rate_limit(
        key=ip_rate_key,
        max_requests=25,
        window_seconds=60,
    )
    if not ip_ok:
        req_id = request_id_ctx.get() or ""
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(ip_retry)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Too many requests from this IP network. Please wait.",
                    "request_id": req_id,
                }
            },
        )

    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post(
    "/attempts/{attempt_id}/items/{position}/answer",
    response_model=AnswerItemResponse,
    tags=["Quiz"],
)
async def answer_quiz_item_gateway(
    attempt_id: uuid.UUID,
    position: int,
    payload: AnswerItemRequest,
    request: Request,
) -> Response:
    """Submit answer for sequential quiz item with dual user and IP rate limits."""
    client_ip = get_trusted_client_ip(request)
    user_id = _get_authenticated_user_id(request)

    # 1. User-level rate limit (20 answers / min per user)
    if user_id:
        user_rate_key = build_rate_limit_key("answer_item_user", user_id)
        user_ok, user_retry = await RateLimiter.check_rate_limit(
            key=user_rate_key,
            max_requests=20,
            window_seconds=60,
        )
        if not user_ok:
            req_id = request_id_ctx.get() or ""
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(user_retry)},
                content={
                    "error": {
                        "code": "RATE_LIMIT_EXCEEDED",
                        "message": "Too many answer submissions for this user account. Please slow down.",
                        "request_id": req_id,
                    }
                },
            )

    # 2. IP-level ceiling (60 answers / min per IP)
    ip_rate_key = build_rate_limit_key("answer_item_ip", client_ip, str(attempt_id))
    ip_ok, ip_retry = await RateLimiter.check_rate_limit(
        key=ip_rate_key,
        max_requests=60,
        window_seconds=60,
    )
    if not ip_ok:
        req_id = request_id_ctx.get() or ""
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(ip_retry)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Too many answer submissions from this network. Please slow down.",
                    "request_id": req_id,
                }
            },
        )

    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post(
    "/attempts/{attempt_id}/allow",
    tags=["Quiz"],
)
async def allow_quiz_attempt_gateway(
    attempt_id: uuid.UUID,
    payload: AllowAttemptRequest,
    request: Request,
) -> Response:
    """Parent or admin override to allow an attempt that was warned, paused, or invalidated."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post(
    "/attempts/{attempt_id}/events",
    response_model=AttemptEventResponse,
    tags=["Quiz"],
)
async def record_attempt_event_gateway(
    attempt_id: uuid.UUID,
    payload: AttemptEventRequest,
    request: Request,
) -> Response:
    """Record anti-cheat event from client."""
    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


@router.post(
    "/attempts/{attempt_id}/submit",
    response_model=SubmitAttemptResponse,
    tags=["Quiz"],
)
async def submit_quiz_attempt_gateway(
    attempt_id: uuid.UUID,
    request: Request,
) -> Response:
    """Finalize quiz attempt, calculate score, emit learning signals, and unlock review.

    Core submit is idempotent, so one transport retry is safe and turns
    a graded-but-lost response into the stored result instead of a 500.
    """
    return await forward_to_core(request, timeout=60.0, retries=1)


@router.get(
    "/attempts/{attempt_id}/review",
    response_model=AttemptReviewResponse,
    tags=["Quiz"],
)
async def review_quiz_attempt_gateway(
    attempt_id: uuid.UUID,
    request: Request,
) -> Response:
    """Review completed quiz attempt with explanations and answer keys."""
    return await forward_to_core(request, timeout=60.0, retries=1)


# -------------------------------------------------------------------------
# Chat & In-App AI Tutor (docs/04_API_CONTRACT.md §2, §3)
# -------------------------------------------------------------------------


@router.post(
    "/chat/sessions",
    response_model=ChatSessionResponse,
    status_code=status.HTTP_201_CREATED,
    tags=["Chat"],
)
async def create_chat_session_gateway(
    request: Request,
    payload: ChatSessionCreateRequest | None = None,
) -> Response:
    """Create a new chat session (enforces quiz in-progress lockout)."""
    body = payload.model_dump(mode="json") if payload else {}
    return await forward_to_core(request, json_body=body)


@router.get("/chat/video-hints/meta", tags=["Chat"])
async def video_hints_meta_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/chat/video-hints/search", tags=["Chat"])
async def video_hints_search_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get(
    "/chat/sessions",
    response_model=list[ChatSessionResponse],
    tags=["Chat"],
)
async def list_chat_sessions_gateway(request: Request) -> Response:
    """List active chat sessions for the authenticated student."""
    return await forward_to_core(request)


@router.get(
    "/chat/sessions/{session_id}",
    response_model=ChatSessionDetailResponse,
    tags=["Chat"],
)
async def get_chat_session_gateway(session_id: uuid.UUID, request: Request) -> Response:
    """Get chat session details and message history with citations."""
    return await forward_to_core(request)


@router.post(
    "/chat/sessions/{session_id}/messages",
    tags=["Chat"],
)
async def send_chat_message_gateway(
    session_id: uuid.UUID,
    payload: ChatMessageCreateRequest,
    request: Request,
) -> Response:
    """Send message to AI tutor with dual user/IP rate limiting and SSE streaming support."""
    client_ip = get_trusted_client_ip(request)
    claims = _get_authenticated_claims(request)
    user_id = claims.get("sub")

    # 1. User-level rate limit (20/min). Demo judges share one student row,
    # so bucket demo by token jti (one bucket per demo session), not user id.
    if user_id:
        bucket = claims.get("jti") if claims.get("is_demo") else user_id
        user_rate_key = build_rate_limit_key("chat_message_user", str(bucket))
        user_ok, user_retry = await RateLimiter.check_rate_limit(
            key=user_rate_key,
            max_requests=20,
            window_seconds=60,
        )
        if not user_ok:
            req_id = request_id_ctx.get() or ""
            return JSONResponse(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                headers={"Retry-After": str(user_retry)},
                content={
                    "error": {
                        "code": "RATE_LIMIT_EXCEEDED",
                        "message": "Too many chat messages. Please wait a moment.",
                        "request_id": req_id,
                    }
                },
            )

    # 2. IP ceiling 300/min: a classroom/judging hall shares one NAT IP.
    ip_rate_key = build_rate_limit_key("chat_message_ip", client_ip)
    ip_ok, ip_retry = await RateLimiter.check_rate_limit(
        key=ip_rate_key,
        max_requests=300,
        window_seconds=60,
    )
    if not ip_ok:
        req_id = request_id_ctx.get() or ""
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(ip_retry)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Too many requests from this network. Please wait.",
                    "request_id": req_id,
                }
            },
        )

    accept = request.headers.get("accept", "")
    wants_sse = ("text/event-stream" in accept) or payload.stream

    if wants_sse:
        return await forward_stream_to_core(request, json_body=payload.model_dump(mode="json"))

    return await forward_to_core(request, json_body=payload.model_dump(mode="json"))


# -------------------------------------------------------------------------
# Progress & Mastery (docs/04_API_CONTRACT.md §7)
# -------------------------------------------------------------------------
@router.get("/progress/{path:path}", tags=["Progress"], operation_id="gateway_progress_get")
async def forward_progress_get(path: str, request: Request) -> Response:
    """Forward progress and mastery GET requests to Core Service."""
    return await forward_to_core(request)


# -------------------------------------------------------------------------
# Spaced Revision (docs/04_API_CONTRACT.md §7)
# -------------------------------------------------------------------------
@router.get("/revision/{path:path}", tags=["Revision"], operation_id="gateway_revision_get")
async def forward_revision_get(path: str, request: Request) -> Response:
    """Forward spaced revision GET requests to Core Service."""
    return await forward_to_core(request)


@router.post("/revision/{path:path}", tags=["Revision"], operation_id="gateway_revision_post")
async def forward_revision_post(path: str, request: Request) -> Response:
    """Forward spaced revision POST requests to Core Service."""
    return await forward_to_core(request)


# -------------------------------------------------------------------------
# Revision Cards & Daily Notes (deterministic, 0 AI tokens)
# -------------------------------------------------------------------------
@router.get("/revision-cards/meta", tags=["Revision Cards"])
async def revision_cards_meta_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/revision-cards/daily", tags=["Revision Cards"])
async def revision_cards_daily_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/revision-cards", tags=["Revision Cards"])
async def revision_cards_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.post("/revision-cards/{card_id}/action", tags=["Revision Cards"])
async def revision_card_action_gateway(card_id: str, request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/revision-cards/{card_id}", tags=["Revision Cards"])
async def revision_card_gateway(card_id: str, request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/study-notes/meta", tags=["Study Notes"])
async def study_notes_meta_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/study-notes", tags=["Study Notes"])
async def study_notes_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.post("/study-notes/{note_id}/polish", tags=["Study Notes"])
async def study_note_polish_gateway(note_id: str, request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/study-notes/{note_id}", tags=["Study Notes"])
async def study_note_gateway(note_id: str, request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/topper-parts/meta", tags=["Topper Parts"])
async def topper_parts_meta_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/topper-parts", tags=["Topper Parts"])
async def topper_parts_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.post("/topper-parts/{part_id}/progress", tags=["Topper Parts"])
async def topper_part_progress_gateway(part_id: str, request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/topper-parts/{part_id}", tags=["Topper Parts"])
async def topper_part_gateway(part_id: str, request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/daily-notes/today", tags=["Daily Notes"])
async def daily_note_today_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.put("/daily-notes/settings", tags=["Daily Notes"])
async def daily_note_settings_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/daily-notes/history", tags=["Daily Notes"])
async def daily_note_history_gateway(request: Request) -> Response:
    return await forward_to_core(request)


@router.get("/daily-notes/{note_date}", tags=["Daily Notes"])
async def daily_note_gateway(note_date: str, request: Request) -> Response:
    return await forward_to_core(request)


# -------------------------------------------------------------------------
# Admin Configuration & Governance
# -------------------------------------------------------------------------


async def _forward_admin(request: Request) -> Response:
    trusted_ip = get_trusted_client_ip(request)
    fail_key = f"rl:admin_pin:ip:{trusted_ip}"
    allowed, retry_after = await RateLimiter.check_rate_limit(
        fail_key, max_requests=300, window_seconds=60
    )
    if not allowed:
        return JSONResponse(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            headers={"Retry-After": str(retry_after)},
            content={
                "error": {
                    "code": "RATE_LIMIT_EXCEEDED",
                    "message": "Too many admin attempts. Please try again later.",
                    "request_id": request_id_ctx.get() or "",
                }
            },
        )
    res = await forward_to_core(request)
    if res.status_code in (401, 403):
        await RateLimiter.record_failure(fail_key)
    elif res.status_code < 400:
        await RateLimiter.record_success(fail_key)
    return res


@router.get("/admin/{path:path}", tags=["Admin"], operation_id="gateway_admin_get")
async def forward_admin_get(path: str, request: Request) -> Response:
    """Forward admin GET requests downstream to Core Service."""
    return await _forward_admin(request)


@router.post("/admin/{path:path}", tags=["Admin"], operation_id="gateway_admin_post")
async def forward_admin_post(path: str, request: Request) -> Response:
    """Forward admin POST requests downstream to Core Service."""
    return await _forward_admin(request)


@router.put("/admin/{path:path}", tags=["Admin"], operation_id="gateway_admin_put")
async def forward_admin_put(path: str, request: Request) -> Response:
    """Forward admin PUT requests downstream to Core Service."""
    return await _forward_admin(request)


@router.patch("/admin/{path:path}", tags=["Admin"], operation_id="gateway_admin_patch")
async def forward_admin_patch(path: str, request: Request) -> Response:
    """Forward admin PATCH requests downstream to Core Service."""
    return await _forward_admin(request)


@router.delete("/admin/{path:path}", tags=["Admin"], operation_id="gateway_admin_delete")
async def forward_admin_delete(path: str, request: Request) -> Response:
    """Forward admin DELETE requests downstream to Core Service."""
    return await _forward_admin(request)


# -------------------------------------------------------------------------
# Parent Dashboard (docs/04_API_CONTRACT.md §8 / P07)
# -------------------------------------------------------------------------
@router.get(
    "/parents/me/dashboard",
    tags=["Parent Dashboard"],
    operation_id="gateway_parent_overview_dashboard_me",
)
async def gateway_parent_overview_dashboard_me(request: Request) -> Response:
    """Forward parent overview dashboard GET requests for current user downstream to Core Service."""
    return await forward_to_core(request)


@router.get(
    "/parents/me/students/{student_id}/dashboard",
    tags=["Parent Dashboard"],
    operation_id="gateway_parent_student_dashboard_me",
)
async def gateway_parent_student_dashboard_me(
    student_id: uuid.UUID,
    request: Request,
) -> Response:
    """Forward parent student dashboard GET requests for current user downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/parents/me/students/{student_id}/change-requests/{request_id}/approve",
    tags=["Parent Dashboard"],
    operation_id="gateway_approve_change_request_me",
)
async def gateway_approve_change_request_me(
    student_id: uuid.UUID,
    request_id: uuid.UUID,
    request: Request,
) -> Response:
    """Forward student change request approval downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/parents/me/students/{student_id}/change-requests/{request_id}/decline",
    tags=["Parent Dashboard"],
    operation_id="gateway_decline_change_request_me",
)
async def gateway_decline_change_request_me(
    student_id: uuid.UUID,
    request_id: uuid.UUID,
    request: Request,
) -> Response:
    """Forward student change request decline downstream to Core Service."""
    return await forward_to_core(request)


@router.get(
    "/parents/{parent_id}/students/{student_id}/dashboard",
    tags=["Parent Dashboard"],
    operation_id="gateway_parent_student_dashboard",
)
async def gateway_parent_student_dashboard(
    parent_id: uuid.UUID,
    student_id: uuid.UUID,
    request: Request,
) -> Response:
    """Forward parent student dashboard GET requests downstream to Core Service."""
    return await forward_to_core(request)


@router.get(
    "/parents/{parent_id}/dashboard",
    tags=["Parent Dashboard"],
    operation_id="gateway_parent_overview_dashboard",
)
async def gateway_parent_overview_dashboard(
    parent_id: uuid.UUID,
    request: Request,
) -> Response:
    """Forward parent overview dashboard GET requests downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/parents/{parent_id}/students/{student_id}/change-requests/{request_id}/approve",
    tags=["Parent Dashboard"],
    operation_id="gateway_approve_change_request_explicit",
)
async def gateway_approve_change_request_explicit(
    parent_id: uuid.UUID,
    student_id: uuid.UUID,
    request_id: uuid.UUID,
    request: Request,
) -> Response:
    """Forward student change request approval downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/parents/{parent_id}/students/{student_id}/change-requests/{request_id}/decline",
    tags=["Parent Dashboard"],
    operation_id="gateway_decline_change_request_explicit",
)
async def gateway_decline_change_request_explicit(
    parent_id: uuid.UUID,
    student_id: uuid.UUID,
    request_id: uuid.UUID,
    request: Request,
) -> Response:
    """Forward student change request decline downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/students/{student_id}/ai-adjustments/{adjustment_id}/undo",
    tags=["Parent Dashboard"],
    operation_id="gateway_undo_ai_adjustment",
)
async def gateway_undo_ai_adjustment(
    student_id: uuid.UUID,
    adjustment_id: str,
    request: Request,
) -> Response:
    """Forward one-tap undo of automated AI adjustments downstream to Core Service."""
    return await forward_to_core(request)


# -------------------------------------------------------------------------
# Notifications (docs/04_API_CONTRACT.md §8 / P07)
# -------------------------------------------------------------------------
@router.get(
    "/notifications",
    tags=["Notifications"],
    operation_id="gateway_notifications_list",
)
async def gateway_notifications_list(request: Request) -> Response:
    """Forward notification listing GET requests downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/notifications/{notification_id}/read",
    tags=["Notifications"],
    operation_id="gateway_notification_mark_read",
)
async def gateway_notification_mark_read(notification_id: uuid.UUID, request: Request) -> Response:
    """Forward single notification mark-read POST requests downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/notifications/read-all",
    tags=["Notifications"],
    operation_id="gateway_notifications_mark_all_read",
)
async def gateway_notifications_mark_all_read(request: Request) -> Response:
    """Forward mark-all-read POST requests downstream to Core Service."""
    return await forward_to_core(request)


@router.get(
    "/notifications/preferences",
    tags=["Notifications"],
    operation_id="gateway_notification_preferences_get",
)
async def gateway_notification_preferences_get(request: Request) -> Response:
    """Forward notification preferences GET requests downstream to Core Service."""
    return await forward_to_core(request)


@router.put(
    "/notifications/preferences",
    tags=["Notifications"],
    operation_id="gateway_notification_preferences_put",
)
async def gateway_notification_preferences_put(request: Request) -> Response:
    """Forward notification preferences PUT requests downstream to Core Service."""
    return await forward_to_core(request)


# -------------------------------------------------------------------------
# Privacy, Parental Consent & Data Lifecycle (docs/04_API_CONTRACT.md / P07b)
# -------------------------------------------------------------------------
@router.post(
    "/parents/consent",
    tags=["Privacy & Data Management"],
    operation_id="gateway_record_parental_consent",
)
async def gateway_record_parental_consent(request: Request) -> Response:
    """Forward parental consent recording POST request downstream to Core Service."""
    return await forward_to_core(request)


@router.get(
    "/parents/consent",
    tags=["Privacy & Data Management"],
    operation_id="gateway_get_parental_consent_status",
)
async def gateway_get_parental_consent_status(request: Request) -> Response:
    """Forward parental consent status GET request downstream to Core Service."""
    return await forward_to_core(request)


@router.get(
    "/parents/consent/current",
    response_model=ConsentVersionDetailResponse,
    tags=["Privacy & Data Management"],
    operation_id="gateway_get_current_consent_version",
)
async def gateway_get_current_consent_version(request: Request) -> Response:
    """Forward active parental consent version terms GET request downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/parents/consent/withdraw",
    response_model=WithdrawConsentResponse,
    tags=["Privacy & Data Management"],
    operation_id="gateway_withdraw_parental_consent",
)
async def gateway_withdraw_parental_consent(request: Request) -> Response:
    """Forward parental consent withdrawal downstream to Core Service."""
    return await forward_to_core(request)


@router.get(
    "/parents/me/export",
    tags=["Privacy & Data Management"],
    operation_id="gateway_export_family_data_get",
)
async def gateway_export_family_data_get(request: Request) -> Response:
    """Forward family data export GET request downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/parents/me/export",
    tags=["Privacy & Data Management"],
    operation_id="gateway_export_family_data_post",
)
async def gateway_export_family_data_post(request: Request) -> Response:
    """Forward family data export POST request downstream to Core Service."""
    return await forward_to_core(request)


@router.get(
    "/parents/me/export/{export_id}/download",
    tags=["Privacy & Data Management"],
    operation_id="gateway_download_family_export",
)
async def gateway_download_family_export(export_id: uuid.UUID, request: Request) -> Response:
    """Forward family data export download GET request downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/users/me/delete",
    tags=["Privacy & Data Management"],
    operation_id="gateway_request_user_deletion",
)
async def gateway_request_user_deletion(request: Request) -> Response:
    """Forward account deletion request downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/users/me/cancel-deletion",
    tags=["Privacy & Data Management"],
    operation_id="gateway_cancel_user_deletion",
)
async def gateway_cancel_user_deletion(request: Request) -> Response:
    """Forward account deletion cancellation downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/families/{family_id}/delete",
    tags=["Privacy & Data Management"],
    operation_id="gateway_request_family_deletion",
)
async def gateway_request_family_deletion(family_id: uuid.UUID, request: Request) -> Response:
    """Forward family deletion request downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/families/{family_id}/cancel-deletion",
    tags=["Privacy & Data Management"],
    operation_id="gateway_cancel_family_deletion",
)
async def gateway_cancel_family_deletion(family_id: uuid.UUID, request: Request) -> Response:
    """Forward family deletion cancellation downstream to Core Service."""
    return await forward_to_core(request)


@router.post(
    "/admin/privacy/purge",
    tags=["Privacy & Data Management"],
    operation_id="gateway_trigger_privacy_purge",
)
async def gateway_trigger_privacy_purge(request: Request) -> Response:
    """Forward privacy purge maintenance trigger downstream to Core Service."""
    return await forward_to_core(request)
