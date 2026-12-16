"""Add is_demo flag to users table for judge demo accounts

Revision ID: 0031_demo_mode_is_demo_flag
Revises: 0030_step1_firebase_auth_onboarding
Create Date: 2026-12-16 22:15:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0031_demo_mode_is_demo_flag"
down_revision: str | None = "0030_step1_firebase_auth_onboarding"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "users",
        sa.Column(
            "is_demo",
            sa.Boolean(),
            nullable=False,
            server_default=sa.text("false"),
        ),
    )


def downgrade() -> None:
    op.drop_column("users", "is_demo")
