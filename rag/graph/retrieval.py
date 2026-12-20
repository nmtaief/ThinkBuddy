"""Graph-only retrieval. The old vector RAG is removed.

Seeding is lexical BM25 over Chunk, Concept, Chapter, Topic, Example,
Exercise and Formula nodes in the graph store, then 1 to 2 hop expansion.
Relevance floor, class/subject/book/chapter scoping and citations are
enforced. answer_key and pdf_page_index never leave this module.
Empty graph returns an empty result, never a vector fallback.
"""

from __future__ import annotations

import logging
import math
import os
import re
from collections import Counter
from typing import Any

from rag.graph.models import Node
from rag.graph.store import GraphStore

logger = logging.getLogger(__name__)

EXPANSION_EDGES = ["PREREQUISITE_OF", "RELATED_TO", "EXAMPLE_OF", "TESTED_BY", "PART_OF", "TEACHES"]
DEFAULT_RELEVANCE_FLOOR = 0.08
HOP_DECAY = {1: 0.85, 2: 0.65, 3: 0.5}
SEED_TYPES = {"Chunk", "Concept", "Chapter", "Topic", "Example", "Exercise", "Formula"}
RESULT_TYPES = {"Chunk", "Example", "Exercise"}
_TOKEN_RE = re.compile(r"[0-9a-zA-Z\u0980-\u09ff]+")
_STOP = {
    "what",
    "is",
    "a",
    "an",
    "the",
    "are",
    "tell",
    "me",
    "about",
    "can",
    "you",
    "explain",
    "how",
    "why",
    "which",
    "when",
    "where",
    "কী",
    "কি",
    "কেন",
    "কীভাবে",
    "বলো",
    "বলুন",
}


def graphrag_enabled() -> bool:
    """GraphRAG is the only retrieval now. Flag defaults on."""
    return os.environ.get("FEATURE_GRAPHRAG_ENABLED", "true").strip().lower() in {
        "1",
        "true",
        "yes",
        "on",
    }


def _tokens(text: str) -> list[str]:
    return [t for t in _TOKEN_RE.findall((text or "").lower()) if t not in _STOP]


def _as_int(value: Any) -> int | None:
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def _in_scope(
    props: dict[str, Any],
    class_level: int | None,
    subject: str | None,
    book_name: str | None,
    chapter_number: int | None = None,
) -> bool:
    if class_level is not None:
        node_class = _as_int(props.get("class_level"))
        if node_class is not None and node_class != class_level:
            return False
    if subject and props.get("subject") not in (None, "", subject.lower()):
        return False
    if book_name and props.get("book_name") not in (None, "", book_name):
        return False
    if chapter_number is not None:
        node_chapter = _as_int(props.get("chapter_number"))
        if node_chapter is not None and node_chapter != chapter_number:
            return False
    return True


def _clean_hit(props: dict[str, Any], score: float, source: str) -> dict[str, Any]:
    chunk_id = str(props.get("chunk_id") or "")
    return {
        "chunk_id": chunk_id,
        "text": props.get("text", ""),
        "score": round(float(score), 4),
        "source": source,
        "citation": {
            "book": props.get("book_name") or props.get("book_title") or "",
            "chapter_number": _as_int(props.get("chapter_number")),
            "chapter_title": props.get("chapter_title", ""),
            "printed_page": _as_int(props.get("printed_page")),
            "chunk_id": chunk_id,
        },
        "book_id": str(props.get("book_id") or ""),
        "chapter_id": str(props.get("chapter_id") or ""),
        "class_level": _as_int(props.get("class_level")),
        "subject": props.get("subject", ""),
        "topic": props.get("topic", ""),
        "content_type": props.get("content_type", ""),
    }


class HybridGraphRetriever:
    """Graph-only retriever. Name kept for call-site compatibility."""

    def __init__(
        self,
        store: GraphStore,
        relevance_floor: float = DEFAULT_RELEVANCE_FLOOR,
        hops: int = 2,
        enabled: bool | None = None,
    ) -> None:
        self.store = store
        self.relevance_floor = relevance_floor
        self.hops = max(1, min(hops, 2))
        self.enabled = graphrag_enabled() if enabled is None else enabled
        self._index: list[tuple[Node, Counter[str], int]] | None = None
        self._df: Counter = Counter()
        self._avg_len = 1.0

    def _build_index(self) -> None:
        docs: list[tuple[Node, Counter[str], int]] = []
        df: Counter[str] = Counter()
        total = 0
        for node in self.store.all_nodes():
            if node.type not in SEED_TYPES:
                continue
            props = node.properties
            text = " ".join(
                str(x)
                for x in (
                    node.name,
                    props.get("topic", ""),
                    props.get("chapter_title", ""),
                    props.get("text", ""),
                    props.get("formula", ""),
                )
            )
            counts = Counter(_tokens(text))
            if not counts:
                continue
            docs.append((node, counts, sum(counts.values())))
            total += sum(counts.values())
            df.update(counts.keys())
        self._index, self._df = docs, df
        self._avg_len = (total / len(docs)) if docs else 1.0

    def _seed_scores(
        self,
        query: str,
        class_level: int | None,
        subject: str | None,
        book_name: str | None,
        chapter_number: int | None,
    ) -> list[tuple[Node, float]]:
        if self._index is None:
            self._build_index()
        from rag.query_normalizer import normalize_query

        q_tokens = _tokens(normalize_query(query))
        if not q_tokens or not self._index:
            return []
        n_docs = len(self._index)
        scored = []
        for node, counts, length in self._index:
            if not _in_scope(node.properties, class_level, subject, book_name, chapter_number):
                continue
            score = 0.0
            for token in q_tokens:
                tf = counts.get(token, 0)
                df = self._df.get(token, 0)
                if not tf and len(token) >= 4:
                    # Bangla suffix stemming: পিথাগোরাস matches পিথাগোরাসের
                    for doc_token, doc_tf in counts.items():
                        if doc_token.startswith(token) or token.startswith(doc_token):
                            tf += doc_tf
                            df = max(df, self._df.get(doc_token, 0))
                if not tf:
                    continue
                idf = math.log(1 + (n_docs - df + 0.5) / (df + 0.5))
                score += idf * (tf * 2.2) / (tf + 1.2 * (0.25 + 0.75 * length / self._avg_len))
            if score > 0:
                scored.append((node, score / (score + 0.5)))
        scored.sort(key=lambda item: -item[1])
        return scored

    async def search(
        self,
        query: str,
        top_k: int = 6,
        class_level: int | None = None,
        subject: str | None = None,
        book_name: str | None = None,
        chapter_number: int | None = None,
        content_types: set[str] | None = None,
        **_ignored: Any,
    ) -> list[dict[str, Any]]:
        if not self.enabled or self.store.is_empty():
            return []
        seeds = self._seed_scores(query, class_level, subject, book_name, chapter_number)
        results: dict[str, dict[str, Any]] = {}
        seed_ids, seed_scores = [], []
        for node, score in seeds[: max(top_k * 4, 12)]:
            if score < self.relevance_floor:
                continue
            seed_ids.append(node.id)
            seed_scores.append(score)
            if node.type in RESULT_TYPES:
                props = dict(node.properties)
                if (
                    content_types
                    and props.get("content_type") not in content_types
                    and node.type.lower() not in content_types
                ):
                    continue
                cleaned = _clean_hit(props, score, "graph:lexical")
                if cleaned["chunk_id"] and cleaned["text"]:
                    results[cleaned["chunk_id"]] = cleaned
        if not seed_ids:
            return []
        try:
            neighbors = self.store.neighbors(seed_ids, EXPANSION_EDGES, hops=self.hops)
        except Exception:
            logger.exception("Graph expansion failed, returning seeds")
            neighbors = []
        base = max(seed_scores)
        for node, hop, via in neighbors:
            if node.type not in RESULT_TYPES:
                continue
            props = dict(node.properties)
            chunk_id = str(props.get("chunk_id") or "")
            if not chunk_id or chunk_id in results or not props.get("text"):
                continue
            if (
                content_types
                and props.get("content_type") not in content_types
                and node.type.lower() not in content_types
            ):
                continue
            if not _in_scope(props, class_level, subject, book_name, chapter_number):
                continue
            score = base * HOP_DECAY.get(hop, 0.5)
            if score < self.relevance_floor:
                continue
            cleaned = _clean_hit(props, score, f"graph:{via.lower()}")
            cleaned["graph_hop"] = hop
            results[chunk_id] = cleaned
        return sorted(results.values(), key=lambda r: -r["score"])[:top_k]
