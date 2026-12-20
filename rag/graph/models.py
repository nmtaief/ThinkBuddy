"""Graph data model and chunk normalization for GraphRAG.

Chunk records are normalized from the shapes ThinkBuddy already uses:
manifest JSONL chunks (rag/ingest.py), Qdrant payloads
(rag/qdrant_store.py BookChunkPayload) and Postgres Chunk rows
(core/curriculum/models.py). Only retrievable chunks may enter the graph.
"""

from __future__ import annotations

import hashlib
import math
import re
from dataclasses import dataclass, field
from typing import Any

NODE_TYPES = {
    "Book",
    "Chapter",
    "Topic",
    "Concept",
    "Formula",
    "Example",
    "Exercise",
    "Chunk",
}

EDGE_TYPES = {
    "PART_OF",
    "TEACHES",
    "PREREQUISITE_OF",
    "EXAMPLE_OF",
    "TESTED_BY",
    "RELATED_TO",
}

# Same rejection flags as rag/ingest.py REJECTION_FLAGS.
REJECTION_FLAGS = {"corrupted_ocr", "truncated", "profanity", "unreadable"}
DEFAULT_MIN_OCR_QUALITY = 0.6


def stable_id(*parts: Any) -> str:
    """Deterministic id so re-ingest upserts instead of duplicating."""
    raw = "|".join(str(p).strip().lower() for p in parts if p is not None)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:24]


def slug(text: str) -> str:
    return re.sub(r"\s+", " ", str(text).strip().lower())


@dataclass(frozen=True)
class Node:
    id: str
    type: str
    name: str
    properties: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.type not in NODE_TYPES:
            raise ValueError(f"Unknown node type: {self.type}")
        # answer_key must never be stored in the graph (Rule 6).
        if "answer_key" in self.properties or "correct_answer" in self.properties:
            raise ValueError("answer_key must not be stored in graph nodes")


@dataclass(frozen=True)
class Edge:
    source_id: str
    target_id: str
    type: str
    properties: dict[str, Any] = field(default_factory=dict)

    def __post_init__(self) -> None:
        if self.type not in EDGE_TYPES:
            raise ValueError(f"Unknown edge type: {self.type}")

    @property
    def key(self) -> tuple[str, str, str]:
        return (self.source_id, self.type, self.target_id)


@dataclass
class ChunkRecord:
    """Normalized textbook chunk, the unit both vector and graph ingest share."""

    chunk_id: str
    text: str
    book_name: str = ""
    book_id: str = ""
    class_level: int | None = None
    subject: str = ""
    chapter_number: int | None = None
    chapter_title: str = ""
    chapter_id: str = ""
    topic: str = ""
    concept_id: str = ""
    concept_title: str = ""
    concept_kind: str = "concept"
    content_type: str = "concept"
    printed_page: int | None = None
    language: str = "bn"
    retrievable: bool = True
    ocr_quality: float = 1.0
    validation_flags: list[str] = field(default_factory=list)

    @classmethod
    def from_dict(cls, item: dict[str, Any], book: dict[str, Any] | None = None,
                  chapters: dict[str, Any] | None = None,
                  concepts: dict[str, Any] | None = None) -> "ChunkRecord":
        book = book or {}
        chapter = (chapters or {}).get(str(item.get("chapter_id", "")), {})
        concept = (concepts or {}).get(str(item.get("concept_id", "")), {})
        flags = item.get("validation_flags") or []
        if isinstance(flags, str):
            flags = [flags]
        content_type = (
            item.get("content_type")
            or item.get("chunk_type")
            or concept.get("kind")
            or "concept"
        )
        # Map Postgres chunk_type vocabulary onto Qdrant content_type vocabulary.
        content_type = {
            "explanation": "concept",
            "definition": "concept",
            "formula": "concept",
            "worked_example": "worked_example",
            "example": "worked_example",
            "exercise": "exercise_question",
            "exercise_question": "exercise_question",
            "concept": "concept",
        }.get(str(content_type), "concept")
        ocr = item.get("ocr_quality", 1.0)
        try:
            ocr = float(ocr)
        except (TypeError, ValueError):
            ocr = 0.0
        if math.isnan(ocr):
            ocr = 0.0
        return cls(
            chunk_id=str(item.get("chunk_id") or item.get("id") or ""),
            text=str(item.get("text") or "").strip(),
            book_name=str(item.get("book_name") or book.get("title") or ""),
            book_id=str(item.get("book_id") or book.get("id") or ""),
            class_level=_as_int(item.get("class_level", book.get("class_level"))),
            subject=str(item.get("subject") or book.get("subject") or "").lower(),
            chapter_number=_as_int(
                item.get("chapter_number", chapter.get("number"))
            ),
            chapter_title=str(item.get("chapter_title") or chapter.get("title") or ""),
            chapter_id=str(item.get("chapter_id") or chapter.get("id") or ""),
            topic=str(item.get("topic") or ""),
            concept_id=str(item.get("concept_id") or concept.get("id") or ""),
            concept_title=str(
                item.get("concept_title") or concept.get("title") or item.get("topic") or ""
            ),
            concept_kind=str(concept.get("kind") or item.get("concept_kind") or "concept"),
            content_type=content_type,
            printed_page=_as_int(item.get("printed_page")),
            language=str(item.get("language") or "bn"),
            retrievable=bool(item.get("retrievable", True)),
            ocr_quality=ocr,
            validation_flags=[str(f) for f in flags],
        )

    def passes_quality_gate(self, min_ocr_quality: float = DEFAULT_MIN_OCR_QUALITY) -> bool:
        """Mirror rag/ingest.py gating. Rejected chunks never enter the graph."""
        if not self.chunk_id or not self.text:
            return False
        if not self.retrievable:
            return False
        if self.ocr_quality < min_ocr_quality:
            return False
        if any(f in REJECTION_FLAGS for f in self.validation_flags):
            return False
        return True

    def scope_properties(self) -> dict[str, Any]:
        return {
            "book_name": self.book_name,
            "book_id": self.book_id,
            "class_level": self.class_level,
            "subject": self.subject,
            "chapter_number": self.chapter_number,
            "chapter_title": self.chapter_title,
            "topic": self.topic,
            "printed_page": self.printed_page,
            "language": self.language,
        }


def _as_int(value: Any) -> int | None:
    if value is None:
        return None
    try:
        return int(value)
    except (TypeError, ValueError):
        return None
