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
    # Mastery tables backing the insights service were modeled earlier but never
    # migrated; create them if absent so fresh installs have the full schema.
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS student_question_history (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL,
            question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
            quiz_mode VARCHAR(32) NOT NULL,
            is_correct BOOLEAN NOT NULL,
            time_taken_sec INTEGER NOT NULL DEFAULT 0,
            attempted_at TIMESTAMPTZ NOT NULL DEFAULT now()
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS idx_history_user_question_py "
        "ON student_question_history (user_id, question_id, attempted_at)"
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS student_question_state (
            user_id UUID NOT NULL,
            question_id UUID NOT NULL REFERENCES questions(id) ON DELETE CASCADE,
            status VARCHAR(32) NOT NULL DEFAULT 'unseen',
            wrong_count INTEGER NOT NULL DEFAULT 0,
            correct_count INTEGER NOT NULL DEFAULT 0,
            consecutive_correct INTEGER NOT NULL DEFAULT 0,
            last_wrong_at TIMESTAMPTZ,
            last_correct_at TIMESTAMPTZ,
            next_review_at TIMESTAMPTZ,
            weakness_weight FLOAT NOT NULL DEFAULT 1.0,
            created_at TIMESTAMPTZ DEFAULT now(),
            updated_at TIMESTAMPTZ DEFAULT now(),
            PRIMARY KEY (user_id, question_id)
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS idx_state_review_priority_py "
        "ON student_question_state (user_id, status, next_review_at, weakness_weight)"
    )
    op.execute(
        """
        CREATE TABLE IF NOT EXISTS student_progress_rollups (
            id UUID PRIMARY KEY,
            user_id UUID NOT NULL,
            grain_level VARCHAR(32) NOT NULL,
            class_level INTEGER NOT NULL,
            subject VARCHAR(64),
            paper VARCHAR(32) NOT NULL DEFAULT '1st',
            chapter_id UUID REFERENCES chapters(id) ON DELETE SET NULL,
            book_topic_id UUID REFERENCES book_topics(id) ON DELETE SET NULL,
            book_topic_name VARCHAR(255),
            total_attempted INTEGER NOT NULL DEFAULT 0,
            weak_count INTEGER NOT NULL DEFAULT 0,
            recovering_count INTEGER NOT NULL DEFAULT 0,
            mastered_count INTEGER NOT NULL DEFAULT 0,
            recovered_from_wrong_count INTEGER NOT NULL DEFAULT 0,
            accuracy_pct FLOAT NOT NULL DEFAULT 0,
            mastery_pct FLOAT NOT NULL DEFAULT 0,
            needs_more_practice BOOLEAN NOT NULL DEFAULT FALSE,
            updated_at TIMESTAMPTZ DEFAULT now(),
            CONSTRAINT uq_student_rollup_py UNIQUE
                (user_id, grain_level, class_level, subject, chapter_id, book_topic_id)
        )
        """
    )
    op.execute(
        "CREATE INDEX IF NOT EXISTS idx_rollups_user_grain_py "
        "ON student_progress_rollups (user_id, grain_level, class_level, subject)"
    )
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
    op.create_index("ix_student_insights_student_id", "student_insights", ["student_id"])


def downgrade() -> None:
    op.drop_index("ix_student_insights_student_id", table_name="student_insights")
    op.drop_index("idx_student_insights_student_computed", table_name="student_insights")
    op.drop_table("student_insights")
