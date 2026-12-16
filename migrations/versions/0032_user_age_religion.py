"""Add age and religion to users (student profile creation)

Revision ID: 0032_user_age_religion
Revises: 0031_student_insights
Create Date: 2026-12-14 23:30:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0032_user_age_religion"
down_revision: str | None = "0031_student_insights"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("users", sa.Column("age", sa.Integer(), nullable=True))
    op.add_column("users", sa.Column("religion", sa.String(length=32), nullable=True))


def downgrade() -> None:
    op.drop_column("users", "religion")
    op.drop_column("users", "age")
