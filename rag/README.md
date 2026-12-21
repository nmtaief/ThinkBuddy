# ThinkBuddy RAG Module: GraphRAG only

The old vector RAG (Qdrant, pgvector search, embedding model, cross-encoder
reranker) has been removed entirely. Retrieval is knowledge graph native:

- Lexical BM25 seeding over graph nodes. No embedding model anywhere in
  the retrieval or ingest path, and no sentence-transformers dependency.
- 1 to 2 hop expansion over prerequisite, related, example-of, tested-by,
  part-of and teaches edges.
- Relevance floor, class/subject/book/chapter scoping.
- Citation tracking (book, chapter, printed page number, chunk id).
- answer_key and pdf_page_index never returned (Rules 6 and 8).
- Empty graph returns no hits, so chat falls back to "not found in
  textbook" instead of hallucinating.

Knowledge base data (manifests, graph export) stays out of git. Load it
with scripts/load_graph_kb.py, or set GRAPH_KB_PATH / GRAPH_KB_URL, or
run Neo4j with NEO4J_URI, NEO4J_USER, NEO4J_PASSWORD. See
rag/graph/README.md.
