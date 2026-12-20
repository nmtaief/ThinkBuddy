"""GraphRAG tests. No services, no embedding model: in-memory graph only."""

from __future__ import annotations

import asyncio

from rag.graph.extraction import LLMExtractor, RuleBasedExtractor, extract_formulas
from rag.graph.ingest import GraphIngestor
from rag.graph.models import ChunkRecord
from rag.graph.retrieval import HybridGraphRetriever
from rag.graph.store import InMemoryGraphStore


def make_chunk(chunk_id: str, **overrides) -> ChunkRecord:
    base = dict(
        chunk_id=chunk_id,
        text="বর্গমূল নির্ণয়ের সূত্র: a^2 = b হলে a = √b",
        book_name="Class 8 Math",
        book_id="book-1",
        class_level=8,
        subject="math",
        chapter_number=1,
        chapter_title="Square and Square Root",
        chapter_id="ch-1",
        topic="square root",
        concept_id="concept-1",
        concept_title="Square root concept",
        content_type="concept",
        printed_page=5,
    )
    base.update(overrides)
    return ChunkRecord(**base)


def sample_chunks() -> list[ChunkRecord]:
    return [
        make_chunk("c1"),
        make_chunk("c2", content_type="worked_example", printed_page=6,
                   text="Example: 9 এর বর্গমূল 3, কারণ 3 x 3 = 9"),
        make_chunk("c3", content_type="exercise_question", printed_page=7,
                   text="Exercise: find the square root of 144"),
        make_chunk("c4", concept_id="concept-2",
                   concept_title="Prime factor method", printed_page=8,
                   text="Prime factor method for square roots"),
    ]


def test_extraction_builds_typed_graph():
    nodes, edges = RuleBasedExtractor().extract(sample_chunks())
    types = {n.type for n in nodes}
    assert {"Book", "Chapter", "Topic", "Concept", "Formula",
            "Example", "Exercise", "Chunk"} <= types
    edge_types = {e.type for e in edges}
    assert {"PART_OF", "TEACHES", "PREREQUISITE_OF",
            "EXAMPLE_OF", "TESTED_BY", "RELATED_TO"} <= edge_types
    assert all("answer_key" not in n.properties for n in nodes)


def test_formula_extraction():
    assert extract_formulas("A = l × w and P = 2(l + w)")
    assert extract_formulas("no math here at all") == []


def test_llm_extractor_disabled_by_default():
    def boom(_text):
        raise AssertionError("LLM must not be called when disabled")

    nodes, _ = LLMExtractor(llm_callable=boom).extract(sample_chunks())
    assert nodes  # rule based results still returned


def test_ingest_quality_gate_rejects_bad_chunks():
    store = InMemoryGraphStore()
    chunks = sample_chunks() + [
        make_chunk("bad-ocr", ocr_quality=0.2),
        make_chunk("bad-flag", validation_flags=["corrupted_ocr"]),
        make_chunk("bad-retrievable", retrievable=False),
    ]
    result = GraphIngestor(store).ingest_chunks(chunks)
    assert result.indexed_chunks == 4
    assert result.rejected_chunks == 3
    assert store.get_node("chunk:bad-ocr") is None
    assert store.get_node("chunk:bad-flag") is None


def test_ingest_is_idempotent():
    store = InMemoryGraphStore()
    ingestor = GraphIngestor(store)
    ingestor.ingest_chunks(sample_chunks())
    first = store.counts()
    ingestor.ingest_chunks(sample_chunks())
    assert store.counts() == first


def test_sync_book_propagates_deletions():
    store = InMemoryGraphStore()
    ingestor = GraphIngestor(store)
    ingestor.sync_book("book-1", "Class 8 Math", sample_chunks())
    assert store.get_node("chunk:c3") is not None
    reduced = [c for c in sample_chunks() if c.chunk_id != "c3"]
    result = ingestor.sync_book("book-1", "Class 8 Math", reduced)
    assert result.deleted_chunks >= 1
    assert store.get_node("chunk:c3") is None
    assert store.get_node("exercise:c3") is None


def seeded_store() -> InMemoryGraphStore:
    store = InMemoryGraphStore()
    GraphIngestor(store).ingest_chunks(sample_chunks())
    return store


def test_graph_retrieval_expands_and_cites():
    retriever = HybridGraphRetriever(seeded_store(), enabled=True)
    results = asyncio.run(retriever.search(
        "square root", top_k=6, class_level=8, subject="math"))
    ids = {r["chunk_id"] for r in results}
    assert "c1" in ids
    assert len(ids) > 1  # graph expansion pulled in neighbours
    for r in results:
        assert "answer_key" not in r
        assert "pdf_page_index" not in r["citation"]
        assert r["citation"]["book"] == "Class 8 Math"
        assert r["citation"]["printed_page"] is not None
        assert r["score"] >= retriever.relevance_floor


def test_retrieval_scoping_and_floor():
    store = seeded_store()
    GraphIngestor(store).ingest_chunks([make_chunk(
        "wrong-class", class_level=9, book_name="Class 9 Math",
        text="square root of big numbers")])
    retriever = HybridGraphRetriever(store, enabled=True)
    results = asyncio.run(retriever.search(
        "square root", class_level=8, subject="math"))
    ids = {r["chunk_id"] for r in results}
    assert "wrong-class" not in ids
    assert all(r["class_level"] in (None, 8) for r in results)
    assert asyncio.run(retriever.search("zzzzqqqq unrelated")) == []


def test_empty_graph_returns_nothing():
    retriever = HybridGraphRetriever(InMemoryGraphStore(), enabled=True)
    assert asyncio.run(retriever.search("square root")) == []
    disabled = HybridGraphRetriever(seeded_store(), enabled=False)
    assert asyncio.run(disabled.search("square root")) == []
