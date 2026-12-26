"""EV/BV book-language hard filter (graph v12 English-version books).

Paired BV/EV fixtures: the same Class 9 Physics chapter/page exists
in both languages, Chemistry is BV-only (graph v11 shape) and the
English subject is EN-only. Language hard-filters within the
subject pool, with pool-existence fallback both ways, so merging
this on graph v11 changes nothing for students.
"""

from __future__ import annotations

import asyncio

from rag.graph.models import Edge, Node
from rag.graph.retrieval import (
    HybridGraphRetriever,
    detect_subject,
    explicit_version_language,
    node_language,
    normalize_language,
)
from rag.graph.store import InMemoryGraphStore


def _chunk(cid, *, subject, book_key, text, page=85, language=None, chapter=3):
    props = {
        "chunk_id": cid,
        "text": text,
        "book_id": f"book-{book_key}",
        "book_name": book_key,
        "book_key": book_key,
        "chapter_id": f"ch-{book_key}-{chapter}",
        "chapter_number": chapter,
        "effective_chapter": chapter,
        "chapter_title": "Force" if language == "en" else "বল",
        "class_level": 9,
        "subject": subject,
        "printed_page": page,
        "true_page_start": page,
        "true_page_end": page,
        "subsection_title": "Newton" if language == "en" else "নিউটন",
    }
    if language is not None:
        props["language"] = language
    return Node(id=f"chunk:{cid}", type="Chunk", name=cid, properties=props)


def _store() -> InMemoryGraphStore:
    store = InMemoryGraphStore()
    store.upsert_nodes(
        [
            # Paired BV/EV Physics, same chapter + page. The EV node
            # deliberately has no language prop: _ev book_key => en.
            _chunk(
                "phy-bv",
                subject="physics",
                book_key="class9_physics",
                language="bn",
                text="নিউটনের তৃতীয় সূত্র: প্রতিটি ক্রিয়ার সমান বিপরীত প্রতিক্রিয়া "
                "আছে। newton third law বল chapter",
            ),
            _chunk(
                "phy-ev",
                subject="physics",
                book_key="class9_physics_ev",
                text="Newton's third law: every action has an equal and opposite "
                "reaction. নিউটন force chapter",
            ),
            _chunk(
                "phy-bv-next",
                subject="physics",
                book_key="class9_physics",
                language="bn",
                page=86,
                text="নিউটনের সূত্রের প্রয়োগ ও ভরবেগের সংরক্ষণ newton application",
            ),
            _chunk(
                "phy-ev-next",
                subject="physics",
                book_key="class9_physics_ev",
                page=86,
                text="Applications of Newton's laws and conservation of momentum",
            ),
            # BV-only subject (graph v11 shape).
            _chunk(
                "chem-bv",
                subject="chemistry",
                book_key="class9_chemistry",
                language="bn",
                chapter=2,
                page=40,
                text="রসায়ন: পরমাণুর গঠন chemistry atom structure chapter",
            ),
            # EN-only subject.
            _chunk(
                "eng-en",
                subject="english",
                book_key="class9_english",
                language="en",
                chapter=1,
                page=10,
                text="English for Today unit one lesson reading passage chapter",
            ),
        ]
    )
    # Cross-language graph edge: expansion must not leak BV into EV.
    store.upsert_edges(
        [Edge(source_id="chunk:phy-ev", target_id="chunk:phy-bv", type="RELATED_TO")]
    )
    return store


def _search(query, **kw):
    retriever = HybridGraphRetriever(_store(), enabled=True)
    hits = asyncio.run(retriever.search(query, top_k=6, class_level=9, **kw))
    return {h["chunk_id"] for h in hits}, hits


def test_language_derivation():
    assert normalize_language("ev") == "en"
    assert normalize_language("english version") == "en"
    assert normalize_language("bv") == "bn"
    assert normalize_language("banglish") == "bn"
    assert normalize_language("") is None
    assert node_language({"book_key": "class9_physics_ev", "subject": "physics"}) == "en"
    assert node_language({"book_key": "class9_physics", "subject": "physics"}) == "bn"
    assert node_language({"subject": "english"}) == "en"
    assert node_language({"language": "en", "book_key": "class9_physics"}) == "en"


def test_version_phrase_and_subject_strip():
    assert explicit_version_language("english version physics chapter 3") == "en"
    assert explicit_version_language("bangla version physics") == "bn"
    assert explicit_version_language("বাংলা ভার্সন পদার্থবিজ্ঞান") == "bn"
    assert explicit_version_language("ইংরেজি ভার্সন physics") == "en"
    assert explicit_version_language("english grammar tense") is None
    # Version phrase is not the English/Bangla subject.
    assert detect_subject("english version physics chapter 3") == "physics"
    assert detect_subject("bangla version physics chapter 3") == "physics"
    assert detect_subject("english grammar tense") == "english_grammar"


def test_lexical_hard_filter_paired_books():
    ids, hits = _search("Newton third law", subject="physics", language="en")
    assert "phy-ev" in ids and "phy-bv" not in ids and "phy-bv-next" not in ids
    assert all(h["language"] == "en" for h in hits)

    ids, hits = _search("নিউটনের তৃতীয় সূত্র", subject="physics", language="bn")
    assert "phy-bv" in ids and "phy-ev" not in ids and "phy-ev-next" not in ids
    assert all(h["language"] == "bn" for h in hits)


def test_pool_existence_fallback_both_ways():
    # English ask on BV-only subject (v11) falls back to BV.
    ids, _ = _search("chemistry atom structure", subject="chemistry", language="en")
    assert "chem-bv" in ids
    # Bangla ask on EN-only English subject falls back to EN.
    ids, _ = _search("english reading passage", subject="english", language="bn")
    assert "eng-en" in ids


def test_structured_page_and_neighbours_filtered():
    ids, _ = _search("physics page 85", subject="physics", language="en")
    assert "phy-ev" in ids and "phy-bv" not in ids and "phy-bv-next" not in ids
    ids, _ = _search("physics page 85", subject="physics", language="bn")
    assert "phy-bv" in ids and "phy-ev" not in ids and "phy-ev-next" not in ids


def test_explicit_version_phrase_without_caller_language():
    ids, _ = _search("english version physics page 85")
    assert "phy-ev" in ids and "phy-bv" not in ids


def test_retrieval_language_precedence():
    from core.chat.orchestrator import _retrieval_language

    # Explicit version phrase beats query language and medium.
    assert _retrieval_language("english version physics bujhiye dao", medium="bn") == "en"
    assert _retrieval_language("bangla version physics explain", medium="en") == "bn"
    # Query language beats medium: Banglish -> bn, English -> en.
    assert _retrieval_language("newtoner tritiyo sutro bujhiye dao", medium="en") == "bn"
    assert _retrieval_language("Explain Newton's third law", medium="bn") == "en"
    assert _retrieval_language("নিউটনের তৃতীয় সূত্র ব্যাখ্যা করো", medium="en") == "bn"
    # Ambiguous query falls back to medium.
    assert _retrieval_language("85", medium="en") == "en"
    assert _retrieval_language("85", medium="bn") == "bn"


def test_heading_index_language_filter_and_v11_fallback(monkeypatch):
    from core.chat import concept_index as ci

    def entry(bk, subject, heading, lang=None):
        e = {
            "b": bk,
            "bk": bk,
            "c": 9,
            "s": subject,
            "ch": "3",
            "ct": "Force",
            "h": heading,
            "p": 85,
            "pe": 85,
            "k": ["definition"],
            "kw": ["newton", "নিউটন"],
            "cid": bk,
            "n": 1,
        }
        if lang:
            e["lang"] = lang
        return e

    # v11-shaped data: no lang field, _ev book_key derives en.
    entries = [
        entry("class9_physics", "physics", "নিউটনের তৃতীয় সূত্র"),
        entry("class9_physics_ev", "physics", "Newton's third law"),
        entry("class9_chemistry", "chemistry", "নিউটন রসায়ন"),
    ]
    monkeypatch.setitem(ci._CACHE, "data", {"meta": {}, "entries": entries})
    en = ci.search_headings("Newton third law", class_level=9, subject="physics", language="en")
    assert en and all(ci.entry_language(m) == "en" for m in en)
    bn = ci.search_headings("নিউটন", class_level=9, subject="physics", language="bn")
    assert bn and all(ci.entry_language(m) == "bn" for m in bn)
    # BV-only subject + English ask falls back instead of empty.
    chem = ci.search_headings("Newton", class_level=9, subject="chemistry", language="en")
    assert chem and ci.entry_language(chem[0]) == "bn"
    hint = ci.chapter_hint(9, "physics", 3, language="en")
    assert "class9_physics_ev" in hint


def test_answer_cache_scope_medium_and_version():
    from core.chat import answer_cache as ac

    assert ac.GRAPH_VERSION == "graph-v12+heading-v4"
    base = {
        "class_level": 9,
        "subject": "physics",
        "language": "en",
        "register": "friendly",
        "length": "standard",
        "intent": "concept_general",
    }
    assert ac.make_scope(**base, medium="en")["medium"] == "en"
    assert ac.make_scope(**base, medium="bn")["medium"] == "bn"
    assert ac.make_scope(**base)["medium"] == "en"  # derived, never shared
    assert ac._scope_hash(ac.make_scope(**base, medium="en")) != ac._scope_hash(
        ac.make_scope(**base, medium="bn")
    )
