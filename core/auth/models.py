"""SQLAlchemy models for authentication, users, and sessions."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Any

from sqlalchemy import Boolean, DateTime, ForeignKey, Index, Integer, String, Text, text
from sqlalchemy.dialects.postgresql import UUID
from sqlalchemy.orm import Mapped, mapped_column, relationship

from core.common.database import Base

if TYPE_CHECKING:
    from core.families.models import StudentProfile


def utcnow() -> datetime:
    return datetime.now(UTC)


class User(Base):
    """Core user account representing students, parents, teachers, and admins."""

    __tablename__ = "users"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    auth_provider: Mapped[str] = mapped_column(String(50), nullable=False)
    auth_uid: Mapped[str] = mapped_column(String(255), unique=True, nullable=False, index=True)
    role: Mapped[str] = mapped_column(
        String(20), nullable=False, index=True
    )  # student, parent, teacher, admin
    display_name: Mapped[str] = mapped_column(Text, nullable=False)  # Unicode Bangla-safe
    phone: Mapped[str | None] = mapped_column(String(30), nullable=True, index=True)
    email: Mapped[str | None] = mapped_column(String(255), nullable=True, index=True)
    locale: Mapped[str] = mapped_column(String(10), default="bn", nullable=False)
    status: Mapped[str] = mapped_column(String(20), default="active", nullable=False)
    has_valid_attestation: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    has_parental_consent: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    consent_version: Mapped[str | None] = mapped_column(String(20), nullable=True)
    consent_terms_hash: Mapped[str | None] = mapped_column(String(64), nullable=True)
    class_level: Mapped[int | None] = mapped_column(Integer, nullable=True)
    medium: Mapped[str | None] = mapped_column(String(20), nullable=True)
    exam_type: Mapped[str | None] = mapped_column(String(40), nullable=True)
    consent_chat_analysis: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    consent_drive_backup: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    onboarding_completed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    is_demo: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    password_hash: Mapped[str | None] = mapped_column(Text, nullable=True)
    email_verified: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    failed_login_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    locked_until: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    password_changed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, onupdate=utcnow, nullable=False
    )
    deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)

    def __init__(self, **kwargs: Any) -> None:
        kwargs.setdefault("has_parental_consent", True)
        super().__init__(**kwargs)

    # Relationships
    sessions: Mapped[list[Session]] = relationship(
        "Session", back_populates="user", cascade="all, delete-orphan"
    )
    student_profile: Mapped[StudentProfile | None] = relationship(
        "StudentProfile", back_populates="user", uselist=False, cascade="all, delete-orphan"
    )

    __table_args__ = (
        Index(
            "ix_users_email_lower",
            text("LOWER(email)"),
            unique=True,
            postgresql_where=text("email IS NOT NULL"),
        ),
    )


class Session(Base):
    """User authentication session tracking rotating refresh tokens."""

    __tablename__ = "sessions"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    device_id: Mapped[uuid.UUID | None] = mapped_column(UUID(as_uuid=True), nullable=True)
    refresh_token_hash: Mapped[str] = mapped_column(String(64), nullable=False, index=True)
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )

    user: Mapped[User] = relationship("User", back_populates="sessions")


Index("ix_sessions_token_active", Session.refresh_token_hash, Session.revoked_at)


class PasswordResetToken(Base):
    """Single-use, time-limited password reset token (SHA-256 hash stored)."""

    __tablename__ = "password_reset_tokens"

    id: Mapped[uuid.UUID] = mapped_column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id: Mapped[uuid.UUID] = mapped_column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), nullable=False, unique=True)
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, index=True
    )
    used_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utcnow, nullable=False
    )
    requested_ip: Mapped[str | None] = mapped_column(String(64), nullable=True)
