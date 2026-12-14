"""Add student_insights snapshots (strengths/weaknesses from quiz history)

Revision ID: 0031_student_insights
Revises: 0030_step1_firebase_auth_onboarding
Create Date: 2026-12-14 22:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0031_student_insights"
down_revision: str | None = "0030_step1_firebase_auth_onboarding"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "student_insights",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("student_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("strengths", postgresql.JSONB(), nullable=False),
        sa.Column("weaknesses", postgresql.JSONB(), nullable=False),
        sa.Column("summary", postgresql.JSONB(), nullable=False),
        sa.Column("payload", postgresql.JSONB(), nullable=False),
        sa.Column("export_key", sa.String(length=512), nullable=True),
        sa.Column("computed_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["student_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.create_index(
        "idx_student_insights_student_computed",
        "student_insights",
        ["student_id", "computed_at"],
    )
    op.create_index(
        "ix_student_insights_student_id", "student_insights", ["student_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_student_insights_student_id", table_name="student_insights")
    op.drop_index("idx_student_insights_student_computed", table_name="student_insights")
    op.drop_table("student_insights")
