"""Create book_topics table (existed only in local DBs until now)

Revision ID: 0035_book_topics
Revises: 0034_structural_chunks
Create Date: 2026-12-16 01:05:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0035_book_topics"
down_revision: str | None = "0034_structural_chunks"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if inspector.has_table("book_topics"):
        return
    op.create_table(
        "book_topics",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("class_level", sa.Integer(), nullable=False),
        sa.Column("version", sa.String(), nullable=False, server_default="bn"),
        sa.Column("subject", sa.String(), nullable=False),
        sa.Column("paper", sa.String(), nullable=True, server_default="1st"),
        sa.Column("book_name", sa.String(), nullable=False),
        sa.Column("author", sa.String(), nullable=True, server_default="NCTB"),
        sa.Column("chapter_number", sa.Integer(), nullable=False),
        sa.Column("chapter_title", sa.String(), nullable=False),
        sa.Column("topic_code", sa.String(), nullable=False),
        sa.Column("book_topic_name", sa.String(), nullable=False),
        sa.Column("parent_topic_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("page_start", sa.Integer(), nullable=False),
        sa.Column("page_end", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.ForeignKeyConstraint(["parent_topic_id"], ["book_topics.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute("ALTER TABLE book_topics ADD COLUMN topic_embedding vector(1024)")
    op.create_index(
        "uq_book_topic",
        "book_topics",
        ["class_level", "version", "subject", "chapter_number", "topic_code"],
        unique=True,
    )
    op.create_index(
        "idx_book_topics_lookup",
        "book_topics",
        ["class_level", "version", "subject", "chapter_number"],
        unique=False,
    )
    op.create_index("idx_book_topics_name", "book_topics", ["book_topic_name"], unique=False)


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("book_topics"):
        return
    # Drop FK constraints from other tables that reference book_topics
    # (e.g. questions.book_topic_id on long-lived local DBs), then the table.
    # Dropping indexes first fails where uq_book_topic is a UNIQUE constraint.
    rows = bind.execute(
        sa.text(
            "SELECT conrelid::regclass::text AS tbl, conname FROM pg_constraint "
            "WHERE confrelid = 'book_topics'::regclass AND contype = 'f' "
            "AND conrelid <> 'book_topics'::regclass"
        )
    ).fetchall()
    for tbl, conname in rows:
        op.execute(f'ALTER TABLE {tbl} DROP CONSTRAINT IF EXISTS "{conname}"')
    op.drop_table("book_topics")
