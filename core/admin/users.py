"""Admin user list, per-user activity ("what is this user doing?"), and issues."""

from __future__ import annotations

import uuid
from typing import Any

from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.admin.models import GoogleDriveConnection
from core.admin.schemas import (
    ActivityAttemptItem,
    ActivityAuditItem,
    ActivityChatSessionItem,
    ActivitySignalItem,
    AdminIssuesResponse,
    AdminUserDetailResponse,
    AdminUserListItem,
    UserActivityResponse,
)
from core.audit.models import AuditLog
from core.auth.models import User
from core.chat.models import ChatMessage, ChatSession
from core.families.models import StudentProfile
from core.privacy.models import AccountDeletion
from core.progress.mastery_models import StudentInsight
from core.quiz.models import LearningSignal, QuizAttempt


def _to_list_item(user: User, profile: StudentProfile | None) -> AdminUserListItem:
    return AdminUserListItem(
        id=user.id,
        display_name=user.display_name,
        email=user.email,
        role=user.role,
        status=user.status,
        locale=user.locale,
        class_level=profile.class_level if profile else user.class_level,
        medium=profile.medium if profile else user.medium,
        school=profile.school if profile else None,
        age=user.age,
        religion=user.religion,
        onboarding_completed=user.onboarding_completed,
        has_parental_consent=user.has_parental_consent,
        created_at=user.created_at,
        updated_at=user.updated_at,
    )


async def list_admin_users(
    db: AsyncSession,
    limit: int = 100,
    offset: int = 0,
    role: str | None = None,
    search: str | None = None,
) -> list[AdminUserListItem]:
    """List all platform users (students, parents, admins) newest first."""
    stmt = (
        select(User, StudentProfile)
        .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
        .order_by(User.created_at.desc())
        .limit(limit)
        .offset(offset)
    )
    if role:
        stmt = stmt.where(User.role == role)
    if search:
        term = f"%{search.strip()}%"
        stmt = stmt.where(
            User.display_name.ilike(term) | User.email.ilike(term) | User.phone.ilike(term)
        )
    rows = (await db.execute(stmt)).all()
    return [_to_list_item(user, profile) for user, profile in rows]


async def _count(db: AsyncSession, stmt: Any) -> int:
    return int((await db.execute(stmt)).scalar_one())


async def get_admin_user_detail(
    db: AsyncSession, user_id: uuid.UUID
) -> AdminUserDetailResponse | None:
    """User profile plus engagement counters for the admin panel."""
    stmt = (
        select(User, StudentProfile)
        .outerjoin(StudentProfile, StudentProfile.user_id == User.id)
        .where(User.id == user_id)
    )
    row = (await db.execute(stmt)).first()
    if row is None:
        return None
    user, profile = row
    base = _to_list_item(user, profile)

    chat_sessions = await _count(
        db, select(func.count()).select_from(ChatSession).where(ChatSession.student_id == user_id)
    )
    chat_messages = await _count(
        db,
        select(func.count())
        .select_from(ChatMessage)
        .join(ChatSession, ChatSession.id == ChatMessage.session_id)
        .where(ChatSession.student_id == user_id),
    )
    attempts = await _count(
        db, select(func.count()).select_from(QuizAttempt).where(QuizAttempt.student_id == user_id)
    )
    signals = await _count(
        db,
        select(func.count())
        .select_from(LearningSignal)
        .where(LearningSignal.student_id == user_id),
    )
    insight = (
        await db.execute(select(StudentInsight.id).where(StudentInsight.student_id == user_id))
    ).first()
    drive = (
        await db.execute(
            select(GoogleDriveConnection.id).where(GoogleDriveConnection.admin_user_id == user_id)
        )
    ).first()

    return AdminUserDetailResponse(
        **base.model_dump(),
        chat_sessions_count=chat_sessions,
        chat_messages_count=chat_messages,
        quiz_attempts_count=attempts,
        learning_signals_count=signals,
        has_insight_snapshot=insight is not None,
        drive_connected=drive is not None,
    )


async def get_user_activity(
    db: AsyncSession, user_id: uuid.UUID, limit: int = 20
) -> UserActivityResponse | None:
    """Recent learning signals, audit actions, chats, and quiz attempts for a user."""
    exists = (await db.execute(select(User.id).where(User.id == user_id))).first()
    if exists is None:
        return None

    sig_stmt = (
        select(LearningSignal)
        .where(LearningSignal.student_id == user_id)
        .order_by(LearningSignal.at.desc())
        .limit(limit)
    )
    signals = [
        ActivitySignalItem(
            id=s.id, source=s.source, concept_id=s.concept_id, weight=s.weight, at=s.at
        )
        for s in (await db.execute(sig_stmt)).scalars().all()
    ]

    audit_stmt = (
        select(AuditLog)
        .where(AuditLog.actor_id == user_id)
        .order_by(AuditLog.at.desc())
        .limit(limit)
    )
    audits = [
        ActivityAuditItem(
            id=a.id, action=a.action, target_type=a.target_type, target_id=a.target_id, at=a.at
        )
        for a in (await db.execute(audit_stmt)).scalars().all()
    ]

    chat_stmt = (
        select(ChatSession)
        .where(ChatSession.student_id == user_id)
        .order_by(ChatSession.created_at.desc())
        .limit(limit)
    )
    chats = [
        ActivityChatSessionItem(id=c.id, title=c.title, subject=c.subject, created_at=c.created_at)
        for c in (await db.execute(chat_stmt)).scalars().all()
    ]

    att_stmt = (
        select(QuizAttempt)
        .where(QuizAttempt.student_id == user_id)
        .order_by(QuizAttempt.created_at.desc())
        .limit(limit)
    )
    attempts = [
        ActivityAttemptItem(
            id=a.id,
            state=a.state,
            mode=a.mode,
            score=a.score,
            created_at=a.created_at,
            started_at=a.started_at,
            submitted_at=a.submitted_at,
        )
        for a in (await db.execute(att_stmt)).scalars().all()
    ]

    return UserActivityResponse(
        user_id=user_id,
        learning_signals=signals,
        audit_logs=audits,
        chat_sessions=chats,
        quiz_attempts=attempts,
    )


async def get_admin_issues(db: AsyncSession) -> AdminIssuesResponse:
    """Platform health snapshot: account states needing admin attention."""
    total = await _count(db, select(func.count()).select_from(User))
    active = await _count(db, select(func.count()).select_from(User).where(User.status == "active"))
    students_no_onboarding = await _count(
        db,
        select(func.count())
        .select_from(User)
        .where(User.role == "student", User.onboarding_completed.is_(False)),
    )
    pending_deletions = await _count(
        db,
        select(func.count())
        .select_from(AccountDeletion)
        .where(AccountDeletion.status == "pending_grace_period"),
    )
    soft_deleted = await _count(
        db, select(func.count()).select_from(User).where(User.deleted_at.is_not(None))
    )
    admins = await _count(db, select(func.count()).select_from(User).where(User.role == "admin"))
    drive_connections = await _count(db, select(func.count()).select_from(GoogleDriveConnection))

    inactive = total - active
    items: list[str] = []
    if pending_deletions:
        items.append(f"{pending_deletions} account deletion(s) pending purge after grace period.")
    if students_no_onboarding:
        items.append(f"{students_no_onboarding} student(s) have not completed onboarding.")
    if inactive:
        items.append(f"{inactive} user(s) are not in active status (suspended/inactive).")
    if soft_deleted:
        items.append(f"{soft_deleted} user(s) are soft-deleted.")
    if admins == 0:
        items.append("No admin accounts exist — set ADMIN_ALLOWLIST_EMAILS and log in.")
    if drive_connections == 0:
        items.append("No admin has connected Google Drive yet (Admin Panel → Drive card).")

    return AdminIssuesResponse(
        total_users=total,
        active_users=active,
        inactive_users=inactive,
        students_without_onboarding=students_no_onboarding,
        pending_deletions=pending_deletions,
        soft_deleted_users=soft_deleted,
        admins_count=admins,
        drive_connections_count=drive_connections,
        attention_items=items,
    )
