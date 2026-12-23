"""Critical audit P1 regressions (2026-12-23): HSC quiz scope, CQ
exact-only, curriculum subjects 11/12/13, Buddy citation gating,
cross-class HSC leak, mojibake repair. Pure-function tests only."""
from core.chat.concept_index import classify_buddy_query, search_headings
from core.chat.orchestrator import _dedupe_citations, repair_mojibake
from core.curriculum.router import _hsc_subjects
from core.hsc.router import hsc_context, hsc_heading_hint, hsc_questions_scoped
from core.quiz.router import _cq_parts
from core.quiz.topic_bank import class_level_values, subject_slugs
from rag.graph.retrieval import parse_structured_intent


def test_class_13_has_class_filter_values():
    # Was [] -> builder fell back to SSC subject questions for Admission.
    assert class_level_values(13) == ["13"]
    assert class_level_values(11) == ["11"]
    assert subject_slugs("business_org") == ["business_org"]
    assert subject_slugs("gk") == ["gk"]


def test_hsc_questions_homework_is_honest_empty_not_cq():
    items, counts = hsc_questions_scoped(11, "physics", None, 10,
                                         format="homework")
    assert items == [] and counts == {}
    items, counts = hsc_questions_scoped(11, "physics", None, 5,
                                         format="creative_part")
    assert items and all(i["format"] == "creative_part" for i in items)


def test_hsc_questions_exact_chapter_first_and_labelled():
    items, counts = hsc_questions_scoped(
        11, "physics", "Physical World and Measurement", 20, format="mcq")
    assert items
    assert counts.get("exact-chapter+class", 0) >= 1
    exact = items[:counts["exact-chapter+class"]]
    assert all("Physical World" in i["chapter"] for i in exact)


def test_curriculum_subjects_11_12_13_are_not_ssc():
    s11 = {s["slug"] for s in _hsc_subjects(11, "science")}
    s12 = {s["slug"] for s in _hsc_subjects(12, "science")}
    s13 = {s["slug"] for s in _hsc_subjects(13, "science")}
    assert "physics" in s11 and "science" not in s11 and "math" not in s11
    assert "physics" in s12
    assert "gk" in s13 and "aptitude" in s13
    ch11 = next(s for s in _hsc_subjects(11, "science")
                if s["slug"] == "physics")["chapters"]
    ch12 = next(s for s in _hsc_subjects(12, "science")
                if s["slug"] == "physics")["chapters"]
    assert ch11 and ch12 and ch11[0]["title_en"] != ch12[0]["title_en"]
    assert all(s["class_level"] == 13 for s in _hsc_subjects(13, "general"))


def test_page_intent_keeps_named_chapter():
    intent = parse_structured_intent("Class 8 Science chapter 1 page 5 explain")
    assert intent.kind == "page" and intent.page == 5
    assert intent.chapter == 1 and intent.class_level == 8


def test_hsc_context_never_leaks_to_junior_class():
    assert hsc_context("explain coulomb law formula", class_level=8,
                       subject="physics") == ""
    assert hsc_heading_hint("coulomb law", class_level=8) == ""
    assert hsc_context("HSC physics coulomb law", class_level=12,
                       subject="physics") != ""


def test_concept_strong_only_same_class():
    matches = search_headings("explain the formula of coulomb",
                              class_level=8, subject="science")
    assert all(not m["strong"] for m in matches if m.get("c") not in (8, None))


def test_ask_ai_prefill_routes_concept_and_no_citations():
    q = ("Please explain this quiz question step by step\n"
         "Subject/chapter: Science — Light\nQuestion: What is refraction?")
    assert classify_buddy_query(q) == "concept_general"

    class Chunk:
        structured_miss = False
        exact_match = True
        score = 0.99
        book_title = "Science"
        chapter_title = "Light"
        chapter_number = 11
        printed_page = 90
        subject = "science"
        class_level = 8
        subsection_id = ""
        text = "refraction light"
    assert _dedupe_citations([Chunk()], 0.99, query=q,
                              expected_class=8) == []


def test_mojibake_repair():
    original = "অধ্যায় এক"
    broken = original.encode("utf-8").decode("latin-1")
    assert repair_mojibake(broken) == original
    assert repair_mojibake("clean text") == "clean text"
    assert "�" not in repair_mojibake("a�b")


def test_cq_parts_structure():
    q = ("Stimulus text. (ক) What is it? (1) (খ) Explain it. (2) "
         "(গ) Apply it. (3) (ঘ) Analyse it. (4)")
    parts = _cq_parts(q)
    assert [p["part"] for p in parts] == ["ক", "খ", "গ", "ঘ"]
    assert [p["marks"] for p in parts] == [1, 2, 3, 4]
    assert _cq_parts("plain question") == []
