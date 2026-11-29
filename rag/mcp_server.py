"""FastMCP Server exposing ThinkBuddy's 3 Decoupled Retrieval Tools.

Run standalone via:
    python -m rag.mcp_server
"""

from __future__ import annotations

import importlib
from typing import Any

from rag.retrieval_tools import (
    get_book_questions as _get_book_questions,
)
from rag.retrieval_tools import (
    get_syllabus_scope as _get_syllabus_scope,
)
from rag.retrieval_tools import (
    get_topic_concepts as _get_topic_concepts,
)

_fastmcp = importlib.import_module("mcp.server.fastmcp")
FastMCP: Any = _fastmcp.FastMCP

mcp = FastMCP("ThinkBuddy Curriculum RAG Tools")


@mcp.tool(
    name="get_syllabus_scope",
    description=(
        "Query the Structural Syllabus Map for an NCTB/HSC textbook to inspect chapter "
        "boundaries, allowed subtopics, key formulas, and prerequisite topics."
    ),
)
async def get_syllabus_scope_tool(
    book_name: str,
    subject: str,
    topic_query: str,
) -> dict[str, Any]:
    return await _get_syllabus_scope(
        book_name=book_name,
        subject=subject,
        topic_query=topic_query,
    )


@mcp.tool(
    name="get_topic_concepts",
    description=(
        "Run filtered hybrid search on textbook concepts to align with exact "
        "NCTB/HSC textbook terminology, notation, and definitions."
    ),
)
async def get_topic_concepts_tool(
    topic: str,
    query: str,
    language: str = "bn",
    top_k: int = 4,
) -> list[dict[str, Any]]:
    return await _get_topic_concepts(
        topic=topic,
        query=query,
        language=language,
        top_k=top_k,
    )


@mcp.tool(
    name="get_book_questions",
    description=(
        "Retrieve sample textbook exercise questions and worked examples. "
        "Never returns answer keys (Rule 6). Shows only printed page numbers (Rule 8)."
    ),
)
async def get_book_questions_tool(
    topic: str,
    question_category: str | None = None,
    count: int = 3,
) -> list[dict[str, Any]]:
    return await _get_book_questions(
        topic=topic,
        question_category=question_category,
        count=count,
    )


if __name__ == "__main__":
    mcp.run()
