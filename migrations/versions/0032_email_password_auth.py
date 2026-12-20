"""Add email/password auth columns, case-insensitive email index, and password_reset_tokens.

Revision ID: 0032_email_password_auth
Revises: 0036_demo_mode_is_demo_flag
Create Date: 2026-12-19
"""

from __future__ import annotations

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

revision = "0032_email_password_auth"
down_revision = "0036_demo_mode_is_demo_flag"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # 1. Duplicate email check before lowercasing / creating unique index
    conn = op.get_bind()
    dups = conn.execute(
        sa.text(
            "SELECT LOWER(TRIM(email)) AS norm_email, COUNT(*) AS cnt "
            "FROM users WHERE email IS NOT NULL "
            "GROUP BY 1 HAVING COUNT(*) > 1"
        )
    ).fetchall()
    if dups:
        dup_list = ", ".join(f"{row[0]} ({row[1]})" for row in dups)
        raise RuntimeError(
            f"Migration 0032 aborted: duplicate case-insensitive emails found in users: {dup_list}. "
            "Resolve duplicates manually before re-running."
        )

    # 2. Add auth columns to users
    op.add_column("users", sa.Column("password_hash", sa.Text(), nullable=True))
    op.add_column(
        "users",
        sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column(
        "users",
        sa.Column("failed_login_count", sa.Integer(), nullable=False, server_default=sa.text("0")),
    )
    op.add_column("users", sa.Column("locked_until", sa.DateTime(timezone=True), nullable=True))
    op.add_column(
        "users", sa.Column("password_changed_at", sa.DateTime(timezone=True), nullable=True)
    )

    # 3. Normalize existing emails to lowercase (not reversible on downgrade)
    op.execute("UPDATE users SET email = LOWER(TRIM(email)) WHERE email IS NOT NULL")

    # 4. Partial unique index on LOWER(email)
    op.create_index(
        "ix_users_email_lower",
        "users",
        [sa.text("LOWER(email)")],
        unique=True,
        postgresql_where=sa.text("email IS NOT NULL"),
    )

    # 5. password_reset_tokens table
    op.create_table(
        "password_reset_tokens",
        sa.Column("id", postgresql.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "user_id",
            postgresql.UUID(as_uuid=True),
            sa.ForeignKey("users.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("token_hash", sa.String(64), nullable=False, unique=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column("requested_ip", sa.String(64), nullable=True),
    )
    op.create_index("ix_password_reset_tokens_user_id", "password_reset_tokens", ["user_id"])
    op.create_index("ix_password_reset_tokens_expires_at", "password_reset_tokens", ["expires_at"])


def downgrade() -> None:
    op.drop_index("ix_password_reset_tokens_expires_at", table_name="password_reset_tokens")
    op.drop_index("ix_password_reset_tokens_user_id", table_name="password_reset_tokens")
    op.drop_table("password_reset_tokens")

    op.drop_index("ix_users_email_lower", table_name="users")
    op.drop_column("users", "password_changed_at")
    op.drop_column("users", "locked_until")
    op.drop_column("users", "failed_login_count")
    op.drop_column("users", "email_verified")
    op.drop_column("users", "password_hash")
