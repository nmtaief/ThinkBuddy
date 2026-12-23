import asyncio
from rag.graph.models import Node
from rag.graph.retrieval import HybridGraphRetriever, _tokens
from rag.graph.store import InMemoryGraphStore

def store():
    s=InMemoryGraphStore()
    chunk=Node(id="chunk:c1",type="Chunk",name="c1",properties={
        "chunk_id":"c1","text":"উদাহরণ: ১,২৫০ টাকার ১৫% মুনাফা ১৮৭.৫০ টাকা","book_name":"Math",
        "book_id":"b1","class_level":6,"subject":"math","chapter_number":2,
        "chapter_title":"মুনাফা","topic":"মুনাফা","printed_page":10,
        "true_page_start":10,"true_page_end":11,"effective_chapter":2})
    ex=Node(id="example:c1",type="Example",name="Example on page 10",properties={
        "chunk_id":"c1","chunk_node_id":"chunk:c1","book_name":"Math","book_id":"b1",
        "class_level":6,"subject":"math","chapter_number":2,"chapter_title":"মুনাফা",
        "topic":"মুনাফা","printed_page":10})
    s.upsert_nodes([chunk,ex]); return s

def test_example_node_indexes_linked_chunk_text():
    r=HybridGraphRetriever(store(),enabled=True)
    hits=asyncio.run(r.search("1250 takar 15 percent munafa",class_level=6,subject="math"))
    assert hits and hits[0]["chunk_id"]=="c1"

def test_page_inside_chunk_span_is_exact():
    r=HybridGraphRetriever(store(),enabled=True)
    hits=asyncio.run(r.search("class 6 math page 11",class_level=6,subject="math"))
    assert hits and hits[0]["exact_match"] is True
    assert hits[0]["citation"]["printed_page_end"]==11

def test_missing_page_is_structured_miss():
    r=HybridGraphRetriever(store(),enabled=True)
    hits=asyncio.run(r.search("class 6 math page 99",class_level=6,subject="math"))
    assert not hits or all(h.get("structured_miss") for h in hits)

def test_numeric_tokens_normalized():
    assert "1250" in _tokens("১,২৫০")
    assert "percent" in _tokens("15%")

def store_with_plain_same_page():
    s=store()
    plain=Node(id="chunk:c2",type="Chunk",name="c2",properties={
        "chunk_id":"c2","text":"মুনাফা কাকে বলে সাধারণ আলোচনা","book_name":"Math",
        "book_id":"b1","class_level":6,"subject":"math","chapter_number":2,
        "chapter_title":"মুনাফা","topic":"মুনাফা","printed_page":10,
        "true_page_start":10,"true_page_end":11,"effective_chapter":2})
    s.upsert_nodes([plain]); return s

def test_example_on_page_ranks_linked_chunk_first_exact():
    r=HybridGraphRetriever(store_with_plain_same_page(),enabled=True)
    hits=asyncio.run(r.search("class 6 math example on page 11",class_level=6,subject="math"))
    assert hits and hits[0]["chunk_id"]=="c1"
    assert hits[0]["exact_match"] is True
    assert all(h["exact_match"] is False for h in hits[1:])

def test_plain_page_ask_still_exact_span():
    r=HybridGraphRetriever(store_with_plain_same_page(),enabled=True)
    hits=asyncio.run(r.search("class 6 math page 11",class_level=6,subject="math"))
    assert hits and any(h["exact_match"] for h in hits)
