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

import json
import logging
import os
import urllib.request
from pathlib import Path
from typing import Any

from rag.graph.ingest import GraphIngestor
from rag.graph.models import Edge, Node
from rag.graph.store import GraphStore, InMemoryGraphStore, Neo4jGraphStore

logger = logging.getLogger(__name__)
_store: GraphStore | None = None


def load_export(store: GraphStore, payload: dict[str, Any]) -> dict[str, int]:
    nodes = []
    for raw in payload.get("nodes", []):
        props = dict(raw.get("properties") or {})
        props.pop("answer_key", None)
        props.pop("correct_answer", None)
        nodes.append(
            Node(
                id=str(raw["id"]),
                type=str(raw["type"]),
                name=str(raw.get("name") or raw["id"]),
                properties=props,
            )
        )
    edges = [
        Edge(
            source_id=str(e.get("source") or e.get("source_id")),
            target_id=str(e.get("target") or e.get("target_id")),
            type=str(e["type"]),
            properties=dict(e.get("properties") or {}),
        )
        for e in payload.get("edges", [])
    ]
    store.upsert_nodes(nodes)
    store.upsert_edges(edges)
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


def get_graph_store() -> GraphStore:
    global _store
    if _store is None:
        _store = build_store()
    return _store


def reset_graph_store(store: GraphStore | None = None) -> None:
    global _store
    _store = store
