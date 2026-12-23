"""Own-data access resolution shared by revision cards and daily notes.

Mirrors core.progress.router.resolve_student_access: a student only ever
sees their own data, a parent must pass student_id and be linked, an admin
must pass student_id explicitly. No student_id means "me" for students.
"""

from __future__ import annotations

import uuid

from fastapi import HTTPException, status
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth.models import User
from core.common.policy import can_access_student


async def resolve_student_id(
    current_user: User,
    db: AsyncSession,
    requested_student_id: uuid.UUID | None = None,
) -> uuid.UUID:
    if current_user.role == "student":
        if requested_student_id and requested_student_id != current_user.id:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={"code": "FORBIDDEN", "message": "Students can only access their own data."},
            )
        return current_user.id
    if current_user.role in ("parent", "admin"):
        if not requested_student_id:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail={
                    "code": "STUDENT_ID_REQUIRED",
                    "message": "student_id is required for parent/admin access.",
                },
            )
        if not await can_access_student(current_user, requested_student_id, db):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail={
                    "code": "FORBIDDEN_STUDENT_ACCESS",
                    "message": "You cannot access this student's data.",
                },
            )
        return requested_student_id
    raise HTTPException(
        status_code=status.HTTP_403_FORBIDDEN,
        detail={"code": "FORBIDDEN", "message": "Unauthorized role."},
    )
