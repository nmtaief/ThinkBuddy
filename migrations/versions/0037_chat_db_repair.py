"""Repair chat DB schema drift behind the 2026-12-22 chat 503.

Production Neon usage_counters accumulated duplicate (student_id, date)
rows (demo quota scalar_one_or_none -> MultipleResultsFound -> every
demo chat 503'd at the pre-check), which means the composite PK/unique
from 0012 is absent in prod. Dedupe (keep the largest counter), add the
unique index record_usage's ON CONFLICT needs, and add any missing
columns on the chat/config tables the ORM selects (drift there poisons
the session and the next query 503s as PendingRollbackError).

All statements are idempotent; safe on a correctly migrated database.

Revision ID: 0037_chat_db_repair
Revises: 0032_email_password_auth
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0037_chat_db_repair"
down_revision: str | None = "0032_email_password_auth"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # usage_counters: columns, dedupe, unique index for ON CONFLICT.
    op.execute(
        "ALTER TABLE usage_counters "
        "ADD COLUMN IF NOT EXISTS chat_messages INTEGER NOT NULL DEFAULT 0, "
        "ADD COLUMN IF NOT EXISTS tokens INTEGER NOT NULL DEFAULT 0"
    )
    op.execute(
        """
        DELETE FROM usage_counters a
        USING usage_counters b
        WHERE a.student_id = b.student_id AND a.date = b.date
          AND (a.chat_messages < b.chat_messages
               OR (a.chat_messages = b.chat_messages AND a.ctid < b.ctid))
        """
    )
    op.execute(
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_usage_counters_student_date "
        "ON usage_counters (student_id, date)"
    )
    # ai_tutor_configs: every column the ORM model selects.
    op.execute(
        "ALTER TABLE ai_tutor_configs "
        "ADD COLUMN IF NOT EXISTS llm_provider VARCHAR(50) NOT NULL DEFAULT 'gemini', "
        "ADD COLUMN IF NOT EXISTS api_key VARCHAR(500), "
        "ADD COLUMN IF NOT EXISTS api_base VARCHAR(255), "
        "ADD COLUMN IF NOT EXISTS primary_model VARCHAR(100) NOT NULL DEFAULT 'deepseek-chat', "
        "ADD COLUMN IF NOT EXISTS fallback_model VARCHAR(100) NOT NULL DEFAULT 'deepseek-chat', "
        "ADD COLUMN IF NOT EXISTS temperature DOUBLE PRECISION NOT NULL DEFAULT 0.3, "
        "ADD COLUMN IF NOT EXISTS system_prompt TEXT, "
        "ADD COLUMN IF NOT EXISTS embedding_provider VARCHAR(50) NOT NULL DEFAULT 'bge-m3', "
        "ADD COLUMN IF NOT EXISTS embedding_api_key VARCHAR(500), "
        "ADD COLUMN IF NOT EXISTS embedding_model VARCHAR(100) NOT NULL DEFAULT 'bge-m3', "
        "ADD COLUMN IF NOT EXISTS embedding_dimensions INTEGER NOT NULL DEFAULT 1024, "
        "ADD COLUMN IF NOT EXISTS confidence_threshold DOUBLE PRECISION NOT NULL DEFAULT 0.45, "
        "ADD COLUMN IF NOT EXISTS max_chunks INTEGER NOT NULL DEFAULT 4, "
        "ADD COLUMN IF NOT EXISTS is_enabled BOOLEAN NOT NULL DEFAULT TRUE, "
        "ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now(), "
        "ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT now()"
    )
    # chat_messages: columns save_turn inserts.
    op.execute(
        "ALTER TABLE chat_messages "
        "ADD COLUMN IF NOT EXISTS language VARCHAR(10) NOT NULL DEFAULT 'bn', "
        "ADD COLUMN IF NOT EXISTS model VARCHAR(100), "
        "ADD COLUMN IF NOT EXISTS tokens_in INTEGER NOT NULL DEFAULT 0, "
        "ADD COLUMN IF NOT EXISTS tokens_out INTEGER NOT NULL DEFAULT 0, "
        "ADD COLUMN IF NOT EXISTS latency_ms INTEGER NOT NULL DEFAULT 0, "
        "ADD COLUMN IF NOT EXISTS retrieval_confidence DOUBLE PRECISION NOT NULL DEFAULT 0.0, "
        "ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ NOT NULL DEFAULT now()"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS uq_usage_counters_student_date")
