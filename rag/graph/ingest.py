"""Graph ingestion from the same chunks vector ingest already processes.

Quality gate first: rejected or low OCR chunks never enter the graph. This
is the fix for the Qdrant path bug where index_manifest_to_layers indexed
every manifest chunk with no quality check. Upserts are idempotent through
deterministic node ids, and sync_book propagates deletions.
"""

from __future__ import annotations

import json
import logging
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from rag.graph.extraction import Extractor, RuleBasedExtractor
from rag.graph.models import DEFAULT_MIN_OCR_QUALITY, ChunkRecord
from rag.graph.store import GraphStore

logger = logging.getLogger(__name__)


@dataclass
class GraphIngestResult:
    total_chunks: int
    indexed_chunks: int
    rejected_chunks: int
    nodes_upserted: int
    edges_upserted: int
    deleted_chunks: int = 0


def parse_manifest(path: str | Path) -> tuple[dict[str, Any], list[ChunkRecord]]:
    """Parse a Knowledge Factory JSONL manifest, same shape as rag/ingest.py."""
    lines = [
        line.strip()
        for line in Path(path).read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]
    if not lines:
        raise ValueError(f"Manifest file is empty: {path}")
    header = json.loads(lines[0])
    if header.get("type") != "book":
        raise ValueError("First line of manifest must be of type 'book'")
    book = header["book"]
    chapters = {str(c["id"]): c for c in header.get("chapters", [])}
    concepts = {str(c["id"]): c for c in header.get("concepts", [])}
    chunks = []
    for line in lines[1:]:
        item = json.loads(line)
        if item.get("type") != "chunk":
            continue
        chunks.append(ChunkRecord.from_dict(item, book=book, chapters=chapters,
                                            concepts=concepts))
    return book, chunks


class GraphIngestor:
    def __init__(
        self,
        store: GraphStore,
        extractor: Extractor | None = None,
        min_ocr_quality: float = DEFAULT_MIN_OCR_QUALITY,
    ) -> None:
        self.store = store
        self.extractor = extractor or RuleBasedExtractor()
        self.min_ocr_quality = min_ocr_quality

    def ingest_chunks(self, chunks: list[ChunkRecord]) -> GraphIngestResult:
        accepted = [c for c in chunks if c.passes_quality_gate(self.min_ocr_quality)]
        rejected = len(chunks) - len(accepted)
        if rejected:
            logger.info("Graph ingest rejected %d chunks at quality gate", rejected)
        nodes, edges = self.extractor.extract(accepted)
        return GraphIngestResult(
            total_chunks=len(chunks),
            indexed_chunks=len(accepted),
            rejected_chunks=rejected,
            nodes_upserted=self.store.upsert_nodes(nodes),
            edges_upserted=self.store.upsert_edges(edges),
        )

    def sync_book(
        self, book_id: str, book_name: str, chunks: list[ChunkRecord]
    ) -> GraphIngestResult:
        """Ingest, then delete graph chunks no longer in the accepted set.

        This is deletion propagation: a chunk removed from the manifest, or
        newly rejected at the quality gate, disappears from the graph on the
        next sync instead of staying searchable forever.
        """
        result = self.ingest_chunks(chunks)
        accepted_ids = {
            c.chunk_id for c in chunks
            if c.passes_quality_gate(self.min_ocr_quality)
        }
        existing_ids = self.store.chunk_ids_for_book(
            book_id=book_id, book_name=book_name
        )
        stale = sorted(existing_ids - accepted_ids)
        result.deleted_chunks = self.store.delete_chunks(stale) if stale else 0
        return result

    def ingest_manifest(self, path: str | Path, sync: bool = True) -> GraphIngestResult:
        book, chunks = parse_manifest(path)
        if sync:
            return self.sync_book(
                book_id=str(book.get("id", "")),
                book_name=str(book.get("title", "")),
                chunks=chunks,
            )
        return self.ingest_chunks(chunks)
