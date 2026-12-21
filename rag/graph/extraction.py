"""Entity and relationship extraction for NCTB textbook chunks.

The default extractor is deterministic and rule based: it builds the graph
from metadata ThinkBuddy already has (book, chapter, concept, topic,
content type) plus formula detection in chunk text. An LLM extractor sits
behind the same interface, disabled by default, for later enrichment.
"""

from __future__ import annotations

import re
from abc import ABC, abstractmethod
from collections.abc import Callable, Iterable
from typing import Any

from rag.graph.models import ChunkRecord, Edge, Node, slug, stable_id

# Lines that look like a formula: an equals sign with math symbols or digits
# on both sides, in Latin or Bengali digits.
_FORMULA_RE = re.compile(r"[^\n।]{0,60}?[A-Za-z\u0980-\u09FF0-9)\]]\s*=\s*[^\n।]{1,80}")
_MATH_HINT_RE = re.compile(r"[+\-*/^√πθΔ×÷]|\d|[০-৯]")


def extract_formulas(text: str, limit: int = 5) -> list[str]:
    formulas: list[str] = []
    # LaTeX spans first: math chunks carry $...$ equations.
    for match in re.finditer(r"\$([^$]{3,200})\$", text or ""):
        candidate = "$" + match.group(1).strip() + "$"
        if candidate not in formulas:
            formulas.append(candidate)
        if len(formulas) >= limit:
            return formulas
    for match in _FORMULA_RE.finditer(text or ""):
        candidate = re.sub(r"\s+", " ", match.group(0)).strip(" ,;:")
        if len(candidate) < 5 or not _MATH_HINT_RE.search(candidate):
            continue
        if candidate not in formulas:
            formulas.append(candidate)
        if len(formulas) >= limit:
            break
    return formulas


class Extractor(ABC):
    """Extraction interface. Implementations return (nodes, edges)."""

    @abstractmethod
    def extract(self, chunks: Iterable[ChunkRecord]) -> tuple[list[Node], list[Edge]]:
        raise NotImplementedError


class RuleBasedExtractor(Extractor):
    """Deterministic extractor over existing chunk metadata.

    Node types: Book, Chapter, Topic, Concept, Formula, Example, Exercise,
    Chunk. Edge types: PART_OF, TEACHES, PREREQUISITE_OF, EXAMPLE_OF,
    TESTED_BY, RELATED_TO.

    Prerequisite order comes from concept order of first appearance inside a
    book, which follows chapter order in manifest and Postgres ingest order.
    It is a heuristic, stated plainly so Taief can replace it with curated
    syllabus prerequisites later.
    """

    def extract(self, chunks: Iterable[ChunkRecord]) -> tuple[list[Node], list[Edge]]:
        nodes: dict[str, Node] = {}
        edges: dict[tuple[str, str, str], Edge] = {}

        def add_node(node: Node) -> Node:
            existing = nodes.get(node.id)
            if existing is None:
                nodes[node.id] = node
                return node
            merged = {**node.properties, **existing.properties}
            nodes[node.id] = Node(existing.id, existing.type, existing.name, merged)
            return nodes[node.id]

        def add_edge(source: str, target: str, kind: str, **props: Any) -> None:
            if source == target:
                return
            edge = Edge(source, target, kind, props)
            edges.setdefault(edge.key, edge)

        concept_order: list[str] = []  # concept ids in first-appearance order
        concept_book: dict[str, str] = {}
        topic_concepts: dict[str, list[str]] = {}

        for chunk in chunks:
            scope = chunk.scope_properties()
            book_key = chunk.book_id or slug(chunk.book_name) or "unknown-book"
            book = add_node(
                Node(
                    id=f"book:{stable_id(book_key)}",
                    type="Book",
                    name=chunk.book_name or book_key,
                    properties={
                        "book_id": chunk.book_id,
                        "class_level": chunk.class_level,
                        "subject": chunk.subject,
                    },
                )
            )
            chapter_key = chunk.chapter_id or f"{book_key}:{chunk.chapter_number}"
            chapter = add_node(
                Node(
                    id=f"chapter:{stable_id(chapter_key)}",
                    type="Chapter",
                    name=chunk.chapter_title or f"Chapter {chunk.chapter_number}",
                    properties={**scope, "chapter_id": chunk.chapter_id},
                )
            )
            add_edge(chapter.id, book.id, "PART_OF")

            topic_name = chunk.topic or chunk.chapter_title
            topic = None
            if topic_name:
                topic = add_node(
                    Node(
                        id=f"topic:{stable_id(book_key, slug(topic_name))}",
                        type="Topic",
                        name=topic_name,
                        properties=dict(scope),
                    )
                )
                add_edge(topic.id, chapter.id, "PART_OF")
                add_edge(chapter.id, topic.id, "TEACHES")

            concept = None
            if chunk.concept_title or chunk.concept_id:
                concept_key = chunk.concept_id or f"{book_key}:{slug(chunk.concept_title)}"
                concept = add_node(
                    Node(
                        id=f"concept:{stable_id(concept_key)}",
                        type="Concept",
                        name=chunk.concept_title or chunk.concept_id,
                        properties={
                            **scope,
                            "concept_id": chunk.concept_id,
                            "kind": chunk.concept_kind,
                        },
                    )
                )
                add_edge(concept.id, chapter.id, "PART_OF")
                add_edge(chapter.id, concept.id, "TEACHES")
                if topic is not None:
                    add_edge(concept.id, topic.id, "PART_OF")
                    topic_concepts.setdefault(topic.id, [])
                    if concept.id not in topic_concepts[topic.id]:
                        topic_concepts[topic.id].append(concept.id)
                if concept.id not in concept_order:
                    concept_order.append(concept.id)
                    concept_book[concept.id] = book.id

            chunk_node = add_node(
                Node(
                    id=f"chunk:{chunk.chunk_id}",
                    type="Chunk",
                    name=chunk.chunk_id,
                    properties={
                        **scope,
                        "chunk_id": chunk.chunk_id,
                        "text": chunk.text,
                        "content_type": chunk.content_type,
                        "concept_id": chunk.concept_id,
                    },
                )
            )
            add_edge(chunk_node.id, chapter.id, "PART_OF")
            if concept is not None:
                add_edge(chunk_node.id, concept.id, "PART_OF")

            if chunk.content_type == "worked_example":
                example = add_node(
                    Node(
                        id=f"example:{chunk.chunk_id}",
                        type="Example",
                        name=f"Example on page {chunk.printed_page}",
                        properties={**scope, "chunk_id": chunk.chunk_id, "text": chunk.text},
                    )
                )
                if concept is not None:
                    add_edge(example.id, concept.id, "EXAMPLE_OF")
                add_edge(example.id, chapter.id, "PART_OF")

            if chunk.content_type == "exercise_question":
                exercise = add_node(
                    Node(
                        id=f"exercise:{chunk.chunk_id}",
                        type="Exercise",
                        name=f"Exercise on page {chunk.printed_page}",
                        properties={**scope, "chunk_id": chunk.chunk_id, "text": chunk.text},
                    )
                )
                if concept is not None:
                    add_edge(concept.id, exercise.id, "TESTED_BY")
                add_edge(exercise.id, chapter.id, "PART_OF")

            for formula_text in extract_formulas(chunk.text):
                formula = add_node(
                    Node(
                        id=f"formula:{stable_id(book_key, slug(formula_text))}",
                        type="Formula",
                        name=formula_text,
                        properties={**scope, "formula": formula_text},
                    )
                )
                if concept is not None:
                    add_edge(formula.id, concept.id, "PART_OF")
                add_edge(formula.id, chapter.id, "PART_OF")

        # Prerequisite chain per book, in first-appearance order.
        by_book: dict[str, list[str]] = {}
        for concept_id in concept_order:
            by_book.setdefault(concept_book[concept_id], []).append(concept_id)
        for ordered in by_book.values():
            for earlier, later in zip(ordered, ordered[1:], strict=False):
                add_edge(earlier, later, "PREREQUISITE_OF", origin="rule_order")

        # Concepts sharing a topic are related.
        for concept_ids in topic_concepts.values():
            for i, left in enumerate(concept_ids):
                for right in concept_ids[i + 1 :]:
                    add_edge(left, right, "RELATED_TO", origin="shared_topic")
                    add_edge(right, left, "RELATED_TO", origin="shared_topic")

        return list(nodes.values()), list(edges.values())


class LLMExtractor(Extractor):
    """Optional LLM enrichment behind the same interface. Disabled by default.

    The caller injects a callable taking chunk text and returning a dict with
    "entities" and "relations" lists. Nothing here calls a provider itself,
    so no key or network dependency enters the graph package.
    """

    def __init__(
        self,
        llm_callable: Callable[[str], dict[str, Any]] | None = None,
        enabled: bool = False,
        base: Extractor | None = None,
    ) -> None:
        self.llm_callable = llm_callable
        self.enabled = enabled
        self.base = base or RuleBasedExtractor()

    def extract(self, chunks: Iterable[ChunkRecord]) -> tuple[list[Node], list[Edge]]:
        chunk_list = list(chunks)
        nodes, edges = self.base.extract(chunk_list)
        if not self.enabled or self.llm_callable is None:
            return nodes, edges
        node_by_id = {n.id: n for n in nodes}
        edge_keys = {e.key for e in edges}
        for chunk in chunk_list:
            result = self.llm_callable(chunk.text) or {}
            for entity in result.get("entities", []):
                name = str(entity.get("name", "")).strip()
                kind = str(entity.get("type", "Concept"))
                if not name or kind not in {"Concept", "Formula", "Topic"}:
                    continue
                node = Node(
                    id=f"{kind.lower()}:{stable_id(slug(name))}",
                    type=kind,
                    name=name,
                    properties={**chunk.scope_properties(), "origin": "llm"},
                )
                node_by_id.setdefault(node.id, node)
            for relation in result.get("relations", []):
                source = str(relation.get("source", "")).strip()
                target = str(relation.get("target", "")).strip()
                kind = str(relation.get("type", "RELATED_TO"))
                if (
                    not source
                    or not target
                    or kind not in {"PREREQUISITE_OF", "RELATED_TO", "EXAMPLE_OF", "TESTED_BY"}
                ):
                    continue
                edge = Edge(
                    f"concept:{stable_id(slug(source))}",
                    f"concept:{stable_id(slug(target))}",
                    kind,
                    {"origin": "llm"},
                )
                if edge.key not in edge_keys:
                    edges.append(edge)
                    edge_keys.add(edge.key)
        return list(node_by_id.values()), edges
