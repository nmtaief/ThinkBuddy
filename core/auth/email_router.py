"""Email + password authentication, password change, and password reset endpoints."""

from __future__ import annotations

import logging
import os
import re
import unicodedata
import uuid
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth.dependencies import get_current_user
from core.auth.models import PasswordResetToken, User
from core.auth.models import Session as DbSession
from core.auth.passwords import (
    hash_password,
    validate_password_strength,
    verify_dummy_password,
    verify_password,
)
from core.auth.tokens import create_access_jwt, generate_secure_token, hash_token
from core.common.config import settings
from core.common.database import get_db_session

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Auth"])

_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_DEMO_EMAIL_SUFFIX = "@demo.thinkbuddy.local"
_LOCKOUT_THRESHOLD = 5
_LOCKOUT_MINUTES = 15
_RESET_TOKEN_MINUTES = 30


def utcnow() -> datetime:
    return datetime.now(UTC)


def _normalize_email(email: str) -> str:
    # Unicode-normalize once (NFKC + casefold) so homoglyph/fullwidth
    # variants cannot create duplicate-looking accounts.
    return unicodedata.normalize("NFKC", email.strip()).casefold()


def _email_provider_configured() -> bool:
    return bool(
        os.environ.get("SMTP_HOST")
        or os.environ.get("RESEND_API_KEY")
        or os.environ.get("BREVO_API_KEY")
    )


async def _issue_session_tokens(
    db: AsyncSession,
    user: User,
) -> dict:
    """Create a DB session and return TokenResponse-compatible dict."""
    refresh_token = generate_secure_token(32)
    refresh_hash = hash_token(refresh_token)
    expires_at = utcnow() + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)

    db_session = DbSession(
        user_id=user.id,
        refresh_token_hash=refresh_hash,
        expires_at=expires_at,
    )
    db.add(db_session)
    await db.flush()

    access_token = create_access_jwt(
        user_id=user.id,
        role=user.role,
        extra_claims={"session_id": str(db_session.id)},
    )
    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "expires_in": settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        "user_id": user.id,
        "role": user.role,
        "onboarding_completed": user.onboarding_completed,
        "is_demo": user.is_demo,
    }


class EmailRegisterRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)
    role: str = Field(default="student", description="student or parent")
    name: str = Field(..., min_length=1, max_length=120)


class EmailLoginRequest(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=1, max_length=128)


class PasswordChangeRequest(BaseModel):
    current_password: str | None = Field(default=None, max_length=128)
    new_password: str = Field(..., min_length=1, max_length=128)


class PasswordResetRequestBody(BaseModel):
    email: str = Field(..., min_length=3, max_length=255)


class PasswordResetConfirmBody(BaseModel):
    token: str = Field(..., min_length=10, max_length=256)
    new_password: str = Field(..., min_length=1, max_length=128)


@router.post("/auth/register", status_code=status.HTTP_201_CREATED)
async def register_with_email(
    payload: EmailRegisterRequest,
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict:
    """Register a new student or parent account with email and password."""
    email = _normalize_email(payload.email)
    if not _EMAIL_RE.match(email):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={

                "code": "INVALID_EMAIL",

                "message": "Invalid email address format.",

            },
        )
    if email.endswith(_DEMO_EMAIL_SUFFIX):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "EMAIL_EXISTS",
                "message": "An account with this email already exists.",
            },
        )
    if payload.role not in ("student", "parent"):
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={

                "code": "INVALID_ROLE",

                "message": "Role must be student or parent.",

            },
        )

    pw_err = validate_password_strength(payload.password)
    if pw_err:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "WEAK_PASSWORD", "message": pw_err},
        )

    existing = (
        await db.execute(select(User.id).where(func.lower(User.email) == email))
    ).scalar_one_or_none()
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "EMAIL_EXISTS",
                "message": "An account with this email already exists.",
            },
        )

    pw_hash = await hash_password(payload.password)
    now = utcnow()
    user = User(
        auth_provider="email",
        auth_uid=f"email:{uuid.uuid4()}",
        role=payload.role,
        display_name=payload.name.strip(),
        email=email,
        email_verified=False,
        password_hash=pw_hash,
        password_changed_at=now,
    )
    db.add(user)
    try:
        await db.flush()
    except IntegrityError:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail={
                "code": "EMAIL_EXISTS",
                "message": "An account with this email already exists.",
            },
        ) from None

    tokens = await _issue_session_tokens(db, user)
    await db.commit()
    logger.info("email_register_success", extra={"user_id": str(user.id), "role": user.role})
    return tokens


@router.post("/auth/login")
async def login_with_email(
    payload: EmailLoginRequest,
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict:
    """Authenticate with email and password (constant-time, lockout-protected)."""
    email = _normalize_email(payload.email)
    user = (
        await db.execute(select(User).where(func.lower(User.email) == email))
    ).scalar_one_or_none()

    now = utcnow()
    if user is None:
        await verify_dummy_password(payload.password)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={

                "code": "USER_NOT_FOUND",

                "message": "User not found. Check your email or register.",

            },
        )
    if user.is_demo or user.password_hash is None:
        await verify_dummy_password(payload.password)
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={

                "code": "INVALID_CREDENTIALS",

                "message": "Wrong credentials. Check your email and password.",

            },
        )

    if user.locked_until is not None and user.locked_until > now:
        await verify_dummy_password(payload.password)
        logger.warning("email_login_locked", extra={"user_id": str(user.id)})
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={

                "code": "INVALID_CREDENTIALS",

                "message": "Wrong credentials. Check your email and password.",

            },
        )

    is_valid, needs_rehash = await verify_password(payload.password, user.password_hash)
    if not is_valid:
        user.failed_login_count = (user.failed_login_count or 0) + 1
        if user.failed_login_count >= _LOCKOUT_THRESHOLD:
            user.locked_until = now + timedelta(minutes=_LOCKOUT_MINUTES)
        await db.commit()
        logger.warning("email_login_failed", extra={"user_id": str(user.id)})
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail={

                "code": "INVALID_CREDENTIALS",

                "message": "Wrong credentials. Check your email and password.",

            },
        )

    user.failed_login_count = 0
    user.locked_until = None
    if needs_rehash:
        user.password_hash = await hash_password(payload.password)
        user.password_changed_at = now

    tokens = await _issue_session_tokens(db, user)
    await db.commit()
    logger.info("email_login_success", extra={"user_id": str(user.id)})
    return tokens


@router.post("/auth/password/change")
async def change_or_set_password(
    payload: PasswordChangeRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict:
    """Change password, or set an initial password for an existing Google user."""
    if current_user.is_demo:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={

                "code": "DEMO_FORBIDDEN",

                "message": "Demo accounts cannot change passwords.",

            },
        )

    if current_user.password_hash is not None:
        if not payload.current_password:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={

                    "code": "INVALID_CREDENTIALS",

                    "message": "Current password is required.",

                },
            )
        ok, _ = await verify_password(payload.current_password, current_user.password_hash)
        if not ok:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail={

                    "code": "INVALID_CREDENTIALS",

                    "message": "Current password is incorrect.",

                },
            )

    pw_err = validate_password_strength(payload.new_password)
    if pw_err:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "WEAK_PASSWORD", "message": pw_err},
        )

    now = utcnow()
    current_user.password_hash = await hash_password(payload.new_password)
    current_user.password_changed_at = now

    # Revoke all existing sessions for this user, then issue a fresh one
    await db.execute(
        update(DbSession)
        .where(DbSession.user_id == current_user.id, DbSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    tokens = await _issue_session_tokens(db, current_user)
    await db.commit()
    logger.info("password_changed", extra={"user_id": str(current_user.id)})
    return tokens


@router.post("/auth/password/reset-request")
async def request_password_reset(
    payload: PasswordResetRequestBody,
    request: Request,
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict:
    """Request a password reset email (503 if no email provider is configured)."""
    if not _email_provider_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "EMAIL_NOT_CONFIGURED",
                "message": "Password reset via email is not configured yet.",
            },
        )

    email = _normalize_email(payload.email)
    user = (
        await db.execute(select(User).where(func.lower(User.email) == email))
    ).scalar_one_or_none()

    if user is not None and not user.is_demo and user.email_verified:
        raw_token = generate_secure_token(32)
        reset_row = PasswordResetToken(
            user_id=user.id,
            token_hash=hash_token(raw_token),
            expires_at=utcnow() + timedelta(minutes=_RESET_TOKEN_MINUTES),
            requested_ip=request.client.host if request.client else None,
        )
        db.add(reset_row)
        await db.commit()
        logger.info("password_reset_requested", extra={"user_id": str(user.id)})

    return {"message": "If an account with that verified email exists, a reset link has been sent."}


@router.post("/auth/password/reset-confirm")
async def confirm_password_reset(
    payload: PasswordResetConfirmBody,
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict:
    """Confirm a password reset token, update password, and revoke all sessions."""
    if not _email_provider_configured():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail={
                "code": "EMAIL_NOT_CONFIGURED",
                "message": "Password reset via email is not configured yet.",
            },
        )

    pw_err = validate_password_strength(payload.new_password)
    if pw_err:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail={"code": "WEAK_PASSWORD", "message": pw_err},
        )

    now = utcnow()
    tok_hash = hash_token(payload.token)
    reset_row = (
        await db.execute(
            select(PasswordResetToken).where(
                PasswordResetToken.token_hash == tok_hash,
                PasswordResetToken.used_at.is_(None),
                PasswordResetToken.expires_at > now,
            )
        )
    ).scalar_one_or_none()

    if reset_row is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={

                "code": "INVALID_RESET_TOKEN",

                "message": "Invalid or expired reset token.",

            },
        )

    user = (await db.execute(select(User).where(User.id == reset_row.user_id))).scalar_one_or_none()
    if user is None or user.is_demo:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail={

                "code": "INVALID_RESET_TOKEN",

                "message": "Invalid or expired reset token.",

            },
        )

    reset_row.used_at = now
    user.password_hash = await hash_password(payload.new_password)
    user.password_changed_at = now
    user.failed_login_count = 0
    user.locked_until = None

    await db.execute(
        update(DbSession)
        .where(DbSession.user_id == user.id, DbSession.revoked_at.is_(None))
        .values(revoked_at=now)
    )
    tokens = await _issue_session_tokens(db, user)
    await db.commit()
    logger.info("password_reset_confirmed", extra={"user_id": str(user.id)})
    return tokens
