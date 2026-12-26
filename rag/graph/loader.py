"""Load the GraphRAG knowledge base into a graph store.

Sources, in order:
1. NEO4J_URI set: production Neo4j store (data loaded by scripts/load_graph_kb.py).
2. GRAPH_KB_PATH: a graph-export.json file, or a directory of manifest
   .jsonl files (textbook text lives there, never in git).
3. GRAPH_KB_URL: https URL of a graph-export.json.
4. Empty in-memory store. Retrieval then returns no hits, honestly.

The export must contain chunk text in node properties for grounding.
Manifest directories always carry text and are preferred for local dev.
"""

from __future__ import annotations

import gc
import json
import logging
import os
import sys
import threading
import urllib.request
from pathlib import Path
from typing import Any

from rag.graph.ingest import GraphIngestor
from rag.graph.models import Edge, Node
from rag.graph.store import GraphStore, InMemoryGraphStore, Neo4jGraphStore

logger = logging.getLogger(__name__)
_store: GraphStore | None = None


# Only properties retrieval/citation actually read. Graph v6 nodes
# carry ~50 provenance fields each; keeping all of them for 37k
# nodes on a 1GB container is a major OOM contributor.
_KEEP_PROPS = {
    "text",
    "formula",
    "book_id",
    "book_name",
    "book_title",
    "chapter_id",
    "chapter_number",
    "chapter_title",
    "chapter_title_clean",
    "chunk_id",
    "class_level",
    "content_type",
    "effective_chapter",
    "exercise_id",
    "exercise_kind",
    "heading_texts",
    "is_answer_key",
    "is_chapter_opener",
    "is_front_matter",
    "is_toc",
    "lesson_number",
    "printed_page",
    "question_numbers",
    "question_type",
    "subject",
    "subsection_id",
    "subsection_title",
    "topic",
    "true_page_start",
    "true_page_end",
    "chunk_node_id",
    "page_offset",
    "book_key",
    "unit_number",
    "stream",
    "language",
    "medium",
    "version",
}


def load_export(store: GraphStore, payload: dict[str, Any]) -> dict[str, int]:
    nodes = []
    for raw in payload.pop("nodes", []):
        props = {
            k: (sys.intern(v) if isinstance(v, str) and len(v) < 200 else v)
            for k, v in (raw.get("properties") or {}).items()
            if k in _KEEP_PROPS
        }
        _name = str(raw.get("name") or raw["id"])
        nodes.append(
            Node(
                # Intern ids/names: edge endpoints and repeated
                # chapter/topic names then share one string object
                # instead of 73k duplicate endpoint strings.
                id=sys.intern(str(raw["id"])),
                type=sys.intern(str(raw["type"])),
                name=sys.intern(_name) if len(_name) < 200 else _name,
                properties=props,
            )
        )
    from types import MappingProxyType

    _empty: Any = MappingProxyType({})  # one shared empty mapping, not 73k dicts
    edges = [
        Edge(
            source_id=sys.intern(str(e.get("source") or e.get("source_id"))),
            target_id=sys.intern(str(e.get("target") or e.get("target_id"))),
            type=sys.intern(str(e["type"])),
            properties=_empty,
        )
        for e in payload.pop("edges", [])
    ]
    payload.clear()
    store.upsert_nodes(nodes)
    store.upsert_edges(edges)
    del nodes, edges
    gc.collect()
    try:  # return the JSON-parse peak to the OS, not just to pymalloc
        import ctypes

        ctypes.CDLL("libc.so.6").malloc_trim(0)
    except Exception as _exc:
        logging.getLogger(__name__).debug("suppressed: %s", _exc)
    return store.counts()


def load_path(store: GraphStore, path: Path) -> dict[str, int]:
    if path.is_dir():
        ingestor = GraphIngestor(store)
        for manifest in sorted(path.glob("*manifest*.jsonl")):
            result = ingestor.ingest_manifest(manifest)
            logger.info("Graph KB manifest %s: %s", manifest.name, result)
        return store.counts()
    return load_export(store, json.loads(path.read_text(encoding="utf-8")))


def build_store() -> GraphStore:
    neo4j_uri = os.environ.get("NEO4J_URI", "").strip()
    if neo4j_uri:
        return Neo4jGraphStore(
            uri=neo4j_uri,
            user=os.environ.get("NEO4J_USER", "neo4j"),
            password=os.environ.get("NEO4J_PASSWORD", ""),
        )
    store = InMemoryGraphStore()
    kb_path = os.environ.get("GRAPH_KB_PATH", "").strip()
    kb_url = os.environ.get("GRAPH_KB_URL", "").strip()
    try:
        if kb_path and Path(kb_path).exists():
            logger.info("Graph KB loaded from %s: %s", kb_path, load_path(store, Path(kb_path)))
        elif kb_url:
            if not kb_url.startswith("https://"):
                raise ValueError("GRAPH_KB_URL must be an https URL")
            with urllib.request.urlopen(kb_url, timeout=60) as response:  # noqa: S310  # nosec B310 - scheme validated https above
                payload = json.loads(response.read().decode("utf-8"))
            logger.info("Graph KB loaded from URL: %s", load_export(store, payload))
        elif Path("fixtures").is_dir():
            # Dev and CI seed: repo fixture manifests, so retrieval works
            # out of the box. Production sets GRAPH_KB_PATH or Neo4j.
            logger.warning("No GRAPH_KB_PATH set; loading fixture manifests as dev seed.")
            logger.info("Graph KB fixture seed: %s", load_path(store, Path("fixtures")))
        else:
            logger.warning(
                "No GRAPH_KB_PATH or GRAPH_KB_URL set. Graph KB is empty; "
                "run scripts/load_graph_kb.py or set the env var."
            )
    except Exception:
        logger.exception("Graph KB load failed; starting with empty graph")
    return store


_store_lock = threading.Lock()


def get_graph_store() -> GraphStore:
    # Lock: graph now loads in a background thread at startup; a chat
    # arriving mid-load must wait for that load, never start a second
    # 97MB download/parse (double memory = OOM on 1GB).
    global _store
    if _store is None:
        with _store_lock:
            if _store is None:
                _store = build_store()
    return _store


def reset_graph_store(store: GraphStore | None = None) -> None:
    global _store
    _store = store
