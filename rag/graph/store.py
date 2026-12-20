"""Graph store abstraction: in-memory for tests, Neo4j for production.

Neo4j is an optional dependency (pip install -e ".[graph]"). All Cypher is
parameterized; labels and relationship types come from the allowlists in
rag.graph.models, never from caller input.
"""

from __future__ import annotations

from abc import ABC, abstractmethod
from collections import defaultdict
from typing import Any

from rag.graph.models import EDGE_TYPES, NODE_TYPES, Edge, Node


class GraphStore(ABC):
    @abstractmethod
    def upsert_nodes(self, nodes: list[Node]) -> int:
        raise NotImplementedError

    @abstractmethod
    def upsert_edges(self, edges: list[Edge]) -> int:
        raise NotImplementedError

    @abstractmethod
    def delete_chunks(self, chunk_ids: list[str]) -> int:
        """Delete Chunk nodes (and their Example/Exercise twins) by chunk id."""
        raise NotImplementedError

    @abstractmethod
    def get_node(self, node_id: str) -> Node | None:
        raise NotImplementedError

    @abstractmethod
    def neighbors(
        self, node_ids: list[str], edge_types: list[str], hops: int = 2
    ) -> list[tuple[Node, int, str]]:
        """Return (node, hop_distance, via_edge_type) reachable within hops."""
        raise NotImplementedError

    @abstractmethod
    def chunk_ids_for_book(self, book_id: str = "", book_name: str = "") -> set[str]:
        raise NotImplementedError

    @abstractmethod
    def counts(self) -> dict[str, int]:
        raise NotImplementedError

    @abstractmethod
    def all_nodes(self) -> list[Node]:
        raise NotImplementedError

    def is_empty(self) -> bool:
        return self.counts().get("nodes", 0) == 0


class InMemoryGraphStore(GraphStore):
    """Dependency-free store used by tests and dry runs."""

    def __init__(self) -> None:
        self._nodes: dict[str, Node] = {}
        self._edges: dict[tuple[str, str, str], Edge] = {}
        self._adjacency: dict[str, list[Edge]] = defaultdict(list)

    def upsert_nodes(self, nodes: list[Node]) -> int:
        for node in nodes:
            existing = self._nodes.get(node.id)
            if existing is None:
                self._nodes[node.id] = node
            else:
                merged = {**existing.properties, **node.properties}
                self._nodes[node.id] = Node(node.id, node.type, node.name, merged)
        return len(nodes)

    def upsert_edges(self, edges: list[Edge]) -> int:
        for edge in edges:
            if edge.key in self._edges:
                continue
            self._edges[edge.key] = edge
            self._adjacency[edge.source_id].append(edge)
            # Traversal is undirected for retrieval expansion; direction is
            # preserved on the Edge itself.
            reverse = Edge(edge.target_id, edge.source_id, edge.type, edge.properties)
            self._adjacency[edge.target_id].append(reverse)
        return len(edges)

    def delete_chunks(self, chunk_ids: list[str]) -> int:
        removed = 0
        doomed = set()
        for chunk_id in chunk_ids:
            doomed.update({f"chunk:{chunk_id}", f"example:{chunk_id}", f"exercise:{chunk_id}"})
        for node_id in doomed:
            if self._nodes.pop(node_id, None) is not None:
                removed += 1
        if removed:
            self._edges = {
                k: e
                for k, e in self._edges.items()
                if e.source_id not in doomed and e.target_id not in doomed
            }
            self._adjacency = defaultdict(list)
            for edge in self._edges.values():
                self._adjacency[edge.source_id].append(edge)
                self._adjacency[edge.target_id].append(
                    Edge(edge.target_id, edge.source_id, edge.type, edge.properties)
                )
        return removed

    def get_node(self, node_id: str) -> Node | None:
        return self._nodes.get(node_id)

    def neighbors(
        self, node_ids: list[str], edge_types: list[str], hops: int = 2
    ) -> list[tuple[Node, int, str]]:
        allowed = set(edge_types) & EDGE_TYPES
        seen: dict[str, tuple[int, str]] = dict.fromkeys(node_ids, (0, ""))
        frontier = list(node_ids)
        for hop in range(1, max(1, hops) + 1):
            next_frontier: list[str] = []
            for node_id in frontier:
                for edge in self._adjacency.get(node_id, []):
                    if edge.type not in allowed or edge.target_id in seen:
                        continue
                    if edge.target_id not in self._nodes:
                        continue
                    seen[edge.target_id] = (hop, edge.type)
                    next_frontier.append(edge.target_id)
            frontier = next_frontier
            if not frontier:
                break
        return [
            (self._nodes[nid], hop, via)
            for nid, (hop, via) in seen.items()
            if hop > 0 and nid in self._nodes
        ]

    def chunk_ids_for_book(self, book_id: str = "", book_name: str = "") -> set[str]:
        result = set()
        for node in self._nodes.values():
            if node.type != "Chunk":
                continue
            if book_id and node.properties.get("book_id") != book_id:
                continue
            if book_name and node.properties.get("book_name") != book_name:
                continue
            result.add(str(node.properties.get("chunk_id")))
        return result

    def counts(self) -> dict[str, int]:
        return {"nodes": len(self._nodes), "edges": len(self._edges)}

    def all_nodes(self) -> list[Node]:
        return list(self._nodes.values())


SCHEMA_STATEMENTS: list[str] = [
    f"CREATE CONSTRAINT thinkbuddy_{label.lower()}_id IF NOT EXISTS "
    f"FOR (n:{label}) REQUIRE n.id IS UNIQUE"
    for label in sorted(NODE_TYPES)
] + [
    "CREATE INDEX thinkbuddy_chunk_book IF NOT EXISTS "
    "FOR (n:Chunk) ON (n.book_id, n.class_level, n.subject)",
    "CREATE INDEX thinkbuddy_concept_name IF NOT EXISTS FOR (n:Concept) ON (n.name)",
]


class Neo4jGraphStore(GraphStore):
    """Neo4j implementation behind the optional `graph` extra.

    Credentials come from the caller (settings or environment), never from
    code. Import is lazy so the package works without the driver installed.
    """

    def __init__(self, uri: str, user: str, password: str, database: str = "neo4j") -> None:
        try:
            from neo4j import GraphDatabase
        except ImportError as exc:
            raise ImportError('Neo4j driver not installed. Run: pip install -e ".[graph]"') from exc
        self._driver = GraphDatabase.driver(uri, auth=(user, password))
        self._database = database

    def close(self) -> None:
        self._driver.close()

    def ensure_schema(self) -> None:
        with self._driver.session(database=self._database) as session:
            for statement in SCHEMA_STATEMENTS:
                session.run(statement)

    def upsert_nodes(self, nodes: list[Node]) -> int:
        by_label: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for node in nodes:
            if node.type not in NODE_TYPES:
                raise ValueError(f"Unknown node type: {node.type}")
            by_label[node.type].append(
                {"id": node.id, "name": node.name, **_clean_props(node.properties)}
            )
        with self._driver.session(database=self._database) as session:
            for label, rows in by_label.items():
                session.run(
                    f"UNWIND $rows AS row MERGE (n:{label} {{id: row.id}}) SET n += row",
                    rows=rows,
                )
        return len(nodes)

    def upsert_edges(self, edges: list[Edge]) -> int:
        by_type: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for edge in edges:
            if edge.type not in EDGE_TYPES:
                raise ValueError(f"Unknown edge type: {edge.type}")
            by_type[edge.type].append(
                {
                    "source": edge.source_id,
                    "target": edge.target_id,
                    **_clean_props(edge.properties),
                }
            )
        with self._driver.session(database=self._database) as session:
            for kind, rows in by_type.items():
                session.run(
                    "UNWIND $rows AS row "
                    "MATCH (a {id: row.source}), (b {id: row.target}) "
                    f"MERGE (a)-[r:{kind}]->(b) SET r += row",
                    rows=rows,
                )
        return len(edges)

    def delete_chunks(self, chunk_ids: list[str]) -> int:
        ids = [
            f"{prefix}:{cid}" for cid in chunk_ids for prefix in ("chunk", "example", "exercise")
        ]
        with self._driver.session(database=self._database) as session:
            result = session.run(
                "MATCH (n) WHERE n.id IN $ids DETACH DELETE n RETURN count(n) AS removed",
                ids=ids,
            )
            record = result.single()
            return int(record["removed"]) if record else 0

    def get_node(self, node_id: str) -> Node | None:
        with self._driver.session(database=self._database) as session:
            record = session.run(
                "MATCH (n {id: $id}) RETURN labels(n)[0] AS type, n AS node",
                id=node_id,
            ).single()
            if record is None:
                return None
            props = dict(record["node"])
            return Node(
                id=node_id,
                type=record["type"],
                name=str(props.pop("name", node_id)),
                properties=props,
            )

    def neighbors(
        self, node_ids: list[str], edge_types: list[str], hops: int = 2
    ) -> list[tuple[Node, int, str]]:
        allowed = [t for t in edge_types if t in EDGE_TYPES]
        if not allowed or not node_ids:
            return []
        rel_pattern = "|".join(allowed)
        hops = max(1, min(int(hops), 3))
        with self._driver.session(database=self._database) as session:
            records = session.run(
                "MATCH (seed) WHERE seed.id IN $ids "
                f"MATCH path = (seed)-[:{rel_pattern}*1..{hops}]-(n) "
                "WHERE NOT n.id IN $ids "
                "RETURN labels(n)[0] AS type, n AS node, "
                "min(length(path)) AS hop, type(relationships(path)[-1]) AS via",
                ids=node_ids,
            )
            results = []
            for record in records:
                props = dict(record["node"])
                node_id = str(props.pop("id"))
                results.append(
                    (
                        Node(
                            id=node_id,
                            type=record["type"],
                            name=str(props.pop("name", node_id)),
                            properties=props,
                        ),
                        int(record["hop"]),
                        str(record["via"]),
                    )
                )
            return results

    def chunk_ids_for_book(self, book_id: str = "", book_name: str = "") -> set[str]:
        with self._driver.session(database=self._database) as session:
            records = session.run(
                "MATCH (n:Chunk) WHERE ($book_id = '' OR n.book_id = $book_id) "
                "AND ($book_name = '' OR n.book_name = $book_name) "
                "RETURN n.chunk_id AS chunk_id",
                book_id=book_id,
                book_name=book_name,
            )
            return {str(r["chunk_id"]) for r in records}

    def counts(self) -> dict[str, int]:
        with self._driver.session(database=self._database) as session:
            record = session.run(
                "MATCH (n) WITH count(n) AS nodes MATCH ()-[r]->() RETURN nodes, count(r) AS edges"
            ).single()
            if record is None:
                return {"nodes": 0, "edges": 0}
            return {"nodes": int(record["nodes"]), "edges": int(record["edges"])}

    def all_nodes(self) -> list[Node]:
        with self._driver.session(database=self._database) as session:
            records = session.run("MATCH (n) RETURN labels(n)[0] AS type, n AS node")
            results = []
            for record in records:
                props = dict(record["node"])
                node_id = str(props.pop("id"))
                results.append(
                    Node(
                        id=node_id,
                        type=record["type"],
                        name=str(props.pop("name", node_id)),
                        properties=props,
                    )
                )
            return results


def _clean_props(props: dict[str, Any]) -> dict[str, Any]:
    """Neo4j properties must be primitives or lists of primitives."""
    cleaned: dict[str, Any] = {}
    for key, value in props.items():
        if value is None or isinstance(value, (str, int, float, bool)):
            cleaned[key] = value
        elif isinstance(value, (list, tuple)):
            cleaned[key] = [str(v) for v in value]
        else:
            cleaned[key] = str(value)
    cleaned.pop("answer_key", None)
    cleaned.pop("correct_answer", None)
    return cleaned
