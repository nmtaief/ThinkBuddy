# ThinkBuddy Knowledge Graph (GraphRAG)

GraphRAG is the only retrieval in ThinkBuddy. The old vector RAG
(Qdrant, pgvector search, BGE-M3 embeddings, cross-encoder reranker)
was removed. There is no embedding model in this setup: seeding is
lexical BM25 over graph nodes, then 1 to 2 hop graph expansion, with a
relevance floor, class/subject/book/chapter scoping and citations.

FEATURE_GRAPHRAG_ENABLED defaults on. Rollback is git revert of the
replacement commit; there is no vector path to fall back to.

## Loading the knowledge base

Textbook manifests and graph-export.json stay out of git (size and
distribution rights). On the production host:

    python scripts/load_graph_kb.py --path /data/manifests
    GRAPH_KB_PATH=/data/manifests
    # or Neo4j:
    NEO4J_URI=bolt://localhost:7687 NEO4J_PASSWORD=... \
        python scripts/load_graph_kb.py --path /data/manifests --store neo4j

GRAPH_KB_URL can point at a hosted graph-export.json instead. The
export must carry chunk text in node properties; manifest directories
always do.

## Architecture

```
manifest JSONL / Postgres chunks
        |
        v
quality gate (retrievable, OCR, rejection flags)   rag/graph/models.py
        |
        v
rule based extraction (LLM optional, off)          rag/graph/extraction.py
        |
        v
graph store: in-memory (tests) or Neo4j            rag/graph/store.py
        |
BM25 lexical seeds -> 1-2 hop expansion    rag/graph/retrieval.py
        -> relevance floor -> class/subject/book scope -> citations
```

## Schema

Nodes: Book, Chapter, Topic, Concept, Formula, Example, Exercise, Chunk.

```
(Book) <-PART_OF- (Chapter) <-PART_OF- (Topic) <-PART_OF- (Concept)
                     |  TEACHES            ^                |  ^
                     +-------> (Concept) --+                |  |
(Chunk) -PART_OF-> (Concept), (Chapter)                     |  |
(Example) -EXAMPLE_OF-> (Concept)                           |  |
(Concept) -TESTED_BY-> (Exercise)                           |  |
(Formula) -PART_OF-> (Concept)                              |  |
(Concept) -PREREQUISITE_OF-> (Concept)   earlier to later --+  |
(Concept) -RELATED_TO-> (Concept)        shared topic ---------+
```

Every Chunk, Example and Exercise node carries book, class, subject,
chapter, topic and printed page, so scope filtering and citations need
no second lookup. answer_key is never stored in the graph and never
returned (Rule 6). pdf_page_index is never returned (Rule 8).

Prerequisite edges currently follow concept order of first appearance in
a book, which follows chapter order. That is a heuristic. Replace with
curated syllabus prerequisites when Taief provides them; the edge type
and retrieval code do not change.

## Migration

```bash
pip install -e ".[graph]"          # optional Neo4j driver only
python scripts/migrate_vector_to_graph.py \
    --manifest fixtures/class8_math_manifest.jsonl --dry-run
NEO4J_URI=bolt://localhost:7687 NEO4J_USER=neo4j NEO4J_PASSWORD=... \
python scripts/migrate_vector_to_graph.py --manifest book.jsonl --store neo4j
# or from the chunks already in Postgres:
python scripts/migrate_vector_to_graph.py --from-postgres --store neo4j
```

Upserts are idempotent (deterministic node ids), progress is
checkpointed, and re-running is safe. Enable retrieval with:

```bash
FEATURE_GRAPHRAG_ENABLED=true
```

## How this addresses the dual-store divergence

The 2026-12-20 RAG audit found pgvector and Qdrant live in different
paths with no single source of truth, no deletion propagation and no
reconciliation, and rejected chunks reaching Qdrant with no quality
check. This layer does not add a third divergent copy:

- One ingestion contract: graph ingest reads the same manifest or
  Postgres chunks as vector ingest, through one ChunkRecord shape.
- Quality gate at the door: rejected, low OCR and non-retrievable
  chunks never enter the graph.
- Deletion propagation: sync_book deletes graph chunks that left the
  accepted set, so removed or newly rejected content stops being
  searchable on the next sync.
- Relevance floor and scope: expansion results must clear the same
  floor as vector seeds and match class, subject and book, fixing the
  silent off-topic retry in the Qdrant tool path.
- Fallback, not failure: graph empty, disabled or erroring returns the
  vector results, so the graph can be rebuilt at any time from source
  chunks without downtime.

Remaining reconciliation work for Taief: apply the same quality gate
and deletion propagation to the Qdrant path (index_manifest_to_layers),
or retire one of the two vector stores so chat and tools ground on the
same corpus.
