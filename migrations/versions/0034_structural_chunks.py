"""Create structural_chunks table (existed only in local DBs until now)

Revision ID: 0034_structural_chunks
Revises: 0033_google_drive_connections
Create Date: 2026-12-16 01:00:00.000000
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "0034_structural_chunks"
down_revision: str | None = "0033_google_drive_connections"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if inspector.has_table("structural_chunks"):
        return
    op.create_table(
        "structural_chunks",
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("book_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("chapter_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("parent_page_chunk_id", postgresql.UUID(as_uuid=True), nullable=True),
        sa.Column("chunk_index", sa.Integer(), nullable=False),
        sa.Column("chunk_type", sa.String(length=50), nullable=False),
        sa.Column("context_header", sa.Text(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("raw_text", sa.Text(), nullable=False),
        sa.Column("printed_page", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=True),
        sa.ForeignKeyConstraint(["book_id"], ["books.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["chapter_id"], ["chapters.id"], ondelete="CASCADE"),
        sa.ForeignKeyConstraint(["parent_page_chunk_id"], ["chunks.id"], ondelete="SET NULL"),
        sa.PrimaryKeyConstraint("id"),
    )
    op.execute("ALTER TABLE structural_chunks ADD COLUMN embedding vector(1024)")
    op.add_column("structural_chunks", sa.Column("tsv", postgresql.TSVECTOR(), nullable=True))
    op.create_index(
        "idx_structural_chunks_book_chapter",
        "structural_chunks",
        ["book_id", "chapter_id"],
        unique=False,
    )
    op.execute(
        "CREATE INDEX idx_structural_chunks_embedding ON structural_chunks "
        "USING hnsw (embedding vector_cosine_ops)"
    )
    op.create_index(
        "idx_structural_chunks_tsv",
        "structural_chunks",
        ["tsv"],
        unique=False,
        postgresql_using="gin",
    )


def downgrade() -> None:
    bind = op.get_bind()
    inspector = sa.inspect(bind)
    if not inspector.has_table("structural_chunks"):
        return
    op.drop_index("idx_structural_chunks_tsv", table_name="structural_chunks")
    op.drop_index("idx_structural_chunks_embedding", table_name="structural_chunks")
    op.drop_index("idx_structural_chunks_book_chapter", table_name="structural_chunks")
    op.drop_table("structural_chunks")
