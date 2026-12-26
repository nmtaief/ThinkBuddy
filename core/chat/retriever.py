"""GraphRAG curriculum retriever for AI Chat.

Lexical seeding over the knowledge graph plus 1 to 2 hop expansion,
class/subject filtering, document context boosting, lexical reranking.
Authoritative page isolation: printed_page only (Rule 8).
"""

from __future__ import annotations

import asyncio as _aio
import copy as _copy
import logging
import time as _time
import uuid
from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Any, cast

from sqlalchemy.ext.asyncio import AsyncSession

from core.chat.schemas import DocumentContext
from rag.graph.loader import get_graph_store
from rag.graph.retrieval import HybridGraphRetriever, parse_structured_intent
from rag.graph.store import GraphStore

logger = logging.getLogger(__name__)

# Retrieval is pure-Python CPU, but candidate-only inverted-index
# scoring (rag/graph/retrieval.py) replaced the full-scan BM25 that
# serialized concurrent chats on the GIL. Still bound CPU
# concurrency with a fair queue, and cache identical scoped queries
# (demo bursts repeat questions) with singleflight.
_RETRIEVAL_SEM = _aio.Semaphore(6)
_RETRIEVAL_CACHE: dict[str, tuple[float, Any]] = {}
_RETRIEVAL_INFLIGHT: dict[str, _aio.Future] = {}
_CACHE_TTL = 3600.0
_CACHE_MAX = 512

# Minimum threshold for considering curriculum retrieval confident
CONFIDENCE_THRESHOLD = 0.45


@dataclass
class RetrievedChunk:
    """Authoritative textbook chunk with separated printed page and PDF page index."""

    chunk_id: uuid.UUID
    book_id: uuid.UUID
    book_title: str
    chapter_id: uuid.UUID
    chapter_title: str
    chapter_number: int | None
    printed_page: int  # User-visible printed textbook page (Rule 8)
    pdf_page_index: int  # Internal PDF page offset (Rule 8)
    text: str
    score: float
    printed_page_end: int = 0  # chunk may span into this page
    exact_match: bool = False
    structured_miss: bool = False  # exact exercise/page absent; no chips
    subject: str = ""
    class_level: int | None = None
    subsection_title: str = ""
    subsection_id: str = ""
    exercise_id: str = ""
    exercise_kind: str = ""


class Reranker(ABC):
    """Abstract reranker interface."""

    @abstractmethod
    async def rerank(self, query: str, candidates: list[RetrievedChunk]) -> list[RetrievedChunk]:
        """Rerank candidates based on semantic relevance to query."""


class LexicalReranker(Reranker):
    """Fast, LLM-free multilingual cross-scorer (Bengali + English lexical overlap)."""

    async def rerank(self, query: str, candidates: list[RetrievedChunk]) -> list[RetrievedChunk]:
        if not candidates:
            return []

        has_bengali = any("\u0980" <= c <= "\u09ff" for c in query)

        stopwords = {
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
            "help",
            "with",
            "how",
            "why",
            "who",
            "which",
            "when",
            "where",
            "ki",
            "konta",
            "kon",
            "er",
            "ta",
            "te",
            "kono",
            "বলো",
            "বলুন",
            "কী",
            "কি",
        }
        import re as _re

        try:
            from rag.query_normalizer import normalize_query as _nq

            _q = _nq(query)
        except Exception:
            _q = query
        tokens = [
            t for t in _re.findall(r"[0-9a-z\u0980-\u09ff]+", _q.lower()) if t not in stopwords
        ]
        query_tokens = set(tokens) if tokens else set(_q.lower().split())

        for chunk in candidates:
            import re as _re2

            chunk_tokens = set(
                _re2.findall(
                    r"[0-9a-z\u0980-\u09ff]+",
                    (chunk.text + " " + chunk.chapter_title + " " + chunk.subsection_title).lower(),
                )
            )
            overlap_ratio = (
                len(query_tokens & chunk_tokens) / len(query_tokens) if query_tokens else 0.0
            )

            if not has_bengali:
                # Non-Bengali / Banglish query: rely on cross-lingual dense embedding without lexical discount
                # Only boost if Latin terms match (e.g., technical or algebraic notation)
                chunk.score = min(1.0, round(chunk.score + overlap_ratio * 0.10, 4))
            else:
                # Bengali query: boost on positive lexical overlap without harshly destroying semantic matches
                if overlap_ratio > 0.0:
                    chunk.score = min(1.0, round(chunk.score * 0.85 + overlap_ratio * 0.25, 4))
                else:
                    # Zero lexical overlap on Bengali query: apply mild damping
                    chunk.score = round(chunk.score * 0.90, 4)

        return sorted(candidates, key=lambda c: c.score, reverse=True)


class ChatRetriever:
    """GraphRAG retrieval with metadata filtering, boosting, reranking."""

    def __init__(
        self,
        session: AsyncSession | None = None,
        graph_store: GraphStore | None = None,
        reranker: Reranker | None = None,
        mock_chunks: list[RetrievedChunk] | None = None,
    ) -> None:
        self.session = session
        self.graph_store = graph_store or get_graph_store()
        self.graph_retriever = HybridGraphRetriever(self.graph_store)
        self.reranker = reranker or LexicalReranker()
        self.mock_chunks = mock_chunks

    async def retrieve(
        self,
        query: str,
        student_profile: dict[str, Any] | None = None,
        document_context: DocumentContext | None = None,
        limit: int = 4,
        language: str | None = None,
        medium: str | None = None,
    ) -> tuple[list[RetrievedChunk], float]:
        # Book language (BV/EV): explicit caller value wins, then
        # the profile's language/medium. Retrieval hard-filters to
        # it within the subject pool, with pool-existence fallback
        # (English ask on a BV-only subject still searches BV).
        language = language or (student_profile or {}).get("language")
        medium = medium or (student_profile or {}).get("medium")
        if self.mock_chunks is not None:
            return await self._process_candidates(
                query, list(self.mock_chunks), document_context, limit
            )
        class_level = subject = None
        chapter_number = None
        if student_profile:
            class_level = student_profile.get("class_level") or None
            subject = student_profile.get("subject") or None
            chapter = student_profile.get("chapter")
            try:
                chapter_number = int(chapter) if chapter else None
            except (TypeError, ValueError):
                chapter_number = None
        _cache_key = (
            f"{query.strip().lower()}|{sorted((student_profile or {}).items())}"
            f"|{document_context}|{limit}|lang={language}|medium={medium}"
        )
        _hit = _RETRIEVAL_CACHE.get(_cache_key)
        if _hit and _time.monotonic() - _hit[0] < _CACHE_TTL:
            return cast(tuple[list[RetrievedChunk], float], _copy.deepcopy(_hit[1]))
        _inflight = _RETRIEVAL_INFLIGHT.get(_cache_key)
        if _inflight is not None:
            return cast(tuple[list[RetrievedChunk], float], _copy.deepcopy(await _inflight))
        _future: _aio.Future = _aio.get_running_loop().create_future()
        _RETRIEVAL_INFLIGHT[_cache_key] = _future
        try:
            result = await self._retrieve_uncached(
                query,
                student_profile,
                document_context,
                limit,
                class_level,
                subject,
                chapter_number,
                language,
                medium,
            )
            if len(_RETRIEVAL_CACHE) >= _CACHE_MAX:
                _RETRIEVAL_CACHE.pop(next(iter(_RETRIEVAL_CACHE)), None)
            _RETRIEVAL_CACHE[_cache_key] = (_time.monotonic(), _copy.deepcopy(result))
            if not _future.done():
                _future.set_result(result)
            return result
        except BaseException as exc:
            if not _future.done():
                _future.set_exception(exc)
            raise
        finally:
            _RETRIEVAL_INFLIGHT.pop(_cache_key, None)

    async def _retrieve_uncached(
        self,
        query: Any,
        student_profile: Any,
        document_context: Any,
        limit: Any,
        class_level: Any,
        subject: Any,
        chapter_number: Any,
        language: Any = None,
        medium: Any = None,
    ) -> tuple[list[RetrievedChunk], float]:
        intent = parse_structured_intent(query)
        if intent is not None:
            class_level = intent.class_level or class_level
            subject = intent.subject or subject
            limit = max(limit, 8)
        try:
            # search() is synchronous CPU work (index build on first
            # query after a restart takes tens of seconds). Running it
            # on the event loop froze ALL core requests -- health,
            # demo login, session create -- until timeouts/restarts
            # produced the repeated "server waking up" message.
            import asyncio as _asyncio

            async with _RETRIEVAL_SEM:
                hits = await _asyncio.to_thread(
                    lambda: _asyncio.run(
                        self.graph_retriever.search(
                            query,
                            top_k=limit * 3,
                            class_level=class_level,
                            subject=subject,
                            chapter_number=chapter_number,
                            language=language,
                            medium=medium,
                        )
                    )
                )
        except Exception as ex:
            logger.warning("Graph retrieval failed: %s", ex)
            hits = []
        candidates = []
        for h in hits:
            try:
                chunk_id = uuid.UUID(h["chunk_id"])
            except (ValueError, AttributeError):
                chunk_id = uuid.uuid5(uuid.NAMESPACE_URL, h["chunk_id"])

            def _uuid(value: str) -> uuid.UUID:
                try:
                    return uuid.UUID(value)
                except (ValueError, AttributeError):
                    return uuid.uuid5(uuid.NAMESPACE_URL, value or "unknown")

            candidates.append(
                RetrievedChunk(
                    chunk_id=chunk_id,
                    book_id=_uuid(h.get("book_id", "")),
                    book_title=h["citation"]["book"],
                    chapter_id=_uuid(h.get("chapter_id", "")),
                    chapter_title=h["citation"]["chapter_title"],
                    chapter_number=h["citation"]["chapter_number"],
                    printed_page=h["citation"]["printed_page"] or 0,
                    printed_page_end=h["citation"].get("printed_page_end")
                    or h["citation"]["printed_page"]
                    or 0,
                    pdf_page_index=0,
                    text=h["text"],
                    score=h["score"],
                    exact_match=bool(h.get("exact_match")),
                    structured_miss=bool(h.get("structured_miss")),
                    subject=str(h.get("subject") or ""),
                    class_level=h.get("class_level"),
                    subsection_title=str(h.get("subsection_title") or ""),
                    subsection_id=str(h.get("subsection_id") or ""),
                    exercise_id=str(h.get("exercise_id") or ""),
                    exercise_kind=str(h.get("exercise_kind") or ""),
                )
            )
        return await self._process_candidates(query, candidates, document_context, limit)

    async def _process_candidates(
        self,
        query: str,
        candidates: list[RetrievedChunk],
        document_context: DocumentContext | None,
        limit: int,
    ) -> tuple[list[RetrievedChunk], float]:
        if not candidates:
            return [], 0.0
        from dataclasses import replace

        working = [replace(c) for c in candidates]
        if document_context:
            for chunk in working:
                if document_context.chapter_id and chunk.chapter_id == document_context.chapter_id:
                    chunk.score = min(1.0, chunk.score + 0.20)
                if (
                    document_context.printed_page
                    and chunk.printed_page == document_context.printed_page
                ):
                    chunk.score = min(1.0, chunk.score + 0.25)
        reranked = (
            working
            if parse_structured_intent(query)
            else await self.reranker.rerank(query, working)
        )
        top = reranked[:limit]
        confidence = round(min(1.0, max(0.0, top[0].score)), 3) if top else 0.0
        return top, confidence
