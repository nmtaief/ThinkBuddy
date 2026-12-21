"""Load the GraphRAG knowledge base.

Usage:
  python scripts/load_graph_kb.py --path /data/manifests
  python scripts/load_graph_kb.py --path /data/graph-export.json
  NEO4J_URI=bolt://localhost:7687 NEO4J_PASSWORD=... \
      python scripts/load_graph_kb.py --path /data/manifests --store neo4j

Textbook manifests and the graph export stay out of git. Place them on
the production host and point GRAPH_KB_PATH at them, or load into Neo4j
with this script. No embedding model is involved at any step.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from rag.graph.loader import load_path  # noqa: E402
from rag.graph.store import InMemoryGraphStore, Neo4jGraphStore  # noqa: E402


def main() -> int:
    parser = argparse.ArgumentParser(description="Load GraphRAG KB")
    parser.add_argument("--path", required=True,
                        help="graph-export.json or manifest directory")
    parser.add_argument("--store", choices=["memory", "neo4j"],
                        default="memory")
    args = parser.parse_args()
    path = Path(args.path)
    if not path.exists():
        print(f"Path not found: {path}")
        return 1
    if args.store == "neo4j":
        password = os.environ.get("NEO4J_PASSWORD", "")
        if not password:
            print("NEO4J_PASSWORD env var is required for --store neo4j")
            return 1
        store = Neo4jGraphStore(
            uri=os.environ.get("NEO4J_URI", "bolt://localhost:7687"),
            user=os.environ.get("NEO4J_USER", "neo4j"),
            password=password)
        store.ensure_schema()
    else:
        store = InMemoryGraphStore()
    counts = load_path(store, path)
    print(f"Graph KB loaded from {path}: {counts}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
