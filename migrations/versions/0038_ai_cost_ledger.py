"""Paid-AI cost ledger columns on usage_counters (15 paisa/month cap).

Revision ID: 0038_ai_cost_ledger
Revises: 0037_chat_db_repair
"""
from collections.abc import Sequence

from alembic import op

revision: str = "0038_ai_cost_ledger"
down_revision: str | None = "0037_chat_db_repair"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute(
        "ALTER TABLE usage_counters "
        "ADD COLUMN IF NOT EXISTS tokens_in INTEGER NOT NULL DEFAULT 0, "
        "ADD COLUMN IF NOT EXISTS tokens_out INTEGER NOT NULL DEFAULT 0, "
        "ADD COLUMN IF NOT EXISTS cost_bdt_micro BIGINT NOT NULL DEFAULT 0"
    )


def downgrade() -> None:
    op.execute(
        "ALTER TABLE usage_counters "
        "DROP COLUMN IF EXISTS cost_bdt_micro, "
        "DROP COLUMN IF EXISTS tokens_out, "
        "DROP COLUMN IF EXISTS tokens_in"
    )
