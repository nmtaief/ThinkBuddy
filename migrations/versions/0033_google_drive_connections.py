"""Add google_drive_connections (admin Drive OAuth for data export storage)

Revision ID: 0033_google_drive_connections
Revises: 0032_user_age_religion
Create Date: 2026-12-15 01:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0033_google_drive_connections"
down_revision: str | None = "0032_user_age_religion"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "google_drive_connections",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("admin_user_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("google_email", sa.String(length=320), nullable=True),
        sa.Column("refresh_token_encrypted", sa.Text(), nullable=False),
        sa.Column("folder_id", sa.String(length=128), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(["admin_user_id"], ["users.id"], ondelete="CASCADE"),
        sa.PrimaryKeyConstraint("id"),
        sa.UniqueConstraint("admin_user_id", name="uq_google_drive_connections_admin"),
    )
    op.create_index(
        "ix_google_drive_connections_admin_user_id",
        "google_drive_connections",
        ["admin_user_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_google_drive_connections_admin_user_id", table_name="google_drive_connections"
    )
    op.drop_table("google_drive_connections")
