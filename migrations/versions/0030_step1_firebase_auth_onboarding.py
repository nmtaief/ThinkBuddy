"""Add Firebase onboarding & consent columns to users table

Revision ID: 0030_step1_firebase_auth_onboarding
Revises: 0029_math_solution_approval_hash_and_triggers
Create Date: 2026-12-14 11:40:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0030_step1_firebase_auth_onboarding"
down_revision: str | None = "0029_math_solution_approval_hash_and_triggers"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("class_level", sa.Integer(), nullable=True))
    op.add_column("users", sa.Column("medium", sa.String(length=20), nullable=True))
    op.add_column("users", sa.Column("exam_type", sa.String(length=40), nullable=True))
    op.add_column(
        "users",
        sa.Column(
            "consent_chat_analysis",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "consent_drive_backup",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )
    op.add_column(
        "users",
        sa.Column(
            "onboarding_completed",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "onboarding_completed")
    op.drop_column("users", "consent_drive_backup")
    op.drop_column("users", "consent_chat_analysis")
    op.drop_column("users", "exam_type")
    op.drop_column("users", "medium")
    op.drop_column("users", "class_level")
