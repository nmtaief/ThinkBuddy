"""Concept-general routing + heading index (2026-12-23 user correction)."""

from core.chat.concept_index import (
    classify_buddy_query,
    heading_hint_text,
    index_meta,
    search_headings,
)
from core.chat.intent import parse_student_intent


def test_concept_questions_route_general():
    for q in [
        "Can you please explain me the formula of coulomb",
        "What is photosynthesis?",
        "Pythagoras theorem ki?",
        "saloksongshleshon kake bole",
        "সালোকসংশ্লেষণ কাকে বলে?",
        "Types of triangle explain koro",
    ]:
        assert classify_buddy_query(q, parse_student_intent(q)) == "concept_general", q


def test_explicit_book_references_route_textbook():
    for q in [
        "Class 8 math chapter 9 exercise 9.1 question 3",
        "page 42 explain koro",
        "বইয়ের ৪২ পৃষ্ঠা বুঝিয়ে দাও",
        "chapter 3 er formula dao",
    ]:
        assert classify_buddy_query(q, parse_student_intent(q)) == "textbook_explicit", q


def test_heading_index_coverage():
    meta = index_meta()
    # Built from graph v11: the v6 index kept pre-offset-fix printed
    # pages, so general-concept citations were several pages wrong.
    assert meta["source"] == "graph-export-core-v11"
    assert meta["entries"] >= 4000
    assert meta["books"] == 71
    assert meta["kinds"]["definition"] >= 1000
    assert meta["kinds"]["formula"] >= 500


def test_coulomb_found_in_class9_physics():
    # Found cross-class as context, but never cited as the Class 8
    # student's own book; strong only for the owning class.
    matches = search_headings("formula of coulomb", class_level=8)
    assert matches and not matches[0]["strong"]
    assert matches[0]["s"] == "physics" and matches[0]["c"] == 9
    assert heading_hint_text(matches) == ""
    own = search_headings("formula of coulomb", class_level=9)
    assert own and own[0]["strong"]
    assert "স্থির বিদ্যুৎ" in heading_hint_text(own)


def test_newton_third_law_cites_corrected_page():
    # Regression: Bangla ask cited Class 9 Physics p.89-92 from the
    # stale v6 heading index; graph v11 places the definition at
    # printed p.85. English/Banglish asks had no Newton alias and
    # matched vector "law" headings instead.
    for q in [
        "Explain Newton's third law",
        "What is Newton's third law?",
        "নিউটনের তৃতীয় সূত্র ব্যাখ্যা করো",
        "newtoner tritiyo sutro bujhiye dao",
    ]:
        matches = search_headings(q, class_level=9)
        assert matches and matches[0]["strong"], q
        top = matches[0]
        assert top["s"] == "physics" and top["c"] == 9 and str(top["ch"]) == "3", q
        assert top["p"] == 85, q
        hint = heading_hint_text(matches)
        assert "p.85" in hint and "p.89" not in hint, q
        # One location only: no second strong book in the hint.
        assert "এসো বলকে জানি" not in hint, q
    # Cross-class: found as context, never cited as the student's book.
    younger = search_headings("Explain Newton's third law", class_level=8)
    assert younger and not younger[0]["strong"]
    assert heading_hint_text(younger) == ""


def test_newton_natural_phrasing_still_cites():
    # Live 2026-12-25 batch-C verify: filler around the concept
    # ("with a simple example. I am class 9.") diluted coverage to
    # 0.38 and Buddy answered uncited despite the exact p.85 heading
    # scoring 28.5. Natural student phrasing must cite.
    for q in [
        "Explain Newton's third law of motion with a simple example. I am class 9.",
        "নিউটনের তৃতীয় সূত্রটা বুঝিয়ে দাও, আমি নবম শ্রেণির ছাত্র।",
    ]:
        matches = search_headings(q, class_level=9)
        assert matches and matches[0]["strong"], q
        assert matches[0]["s"] == "physics" and matches[0]["p"] == 85, q


def test_no_false_strong_match():
    matches = search_headings("capital of France", class_level=8)
    assert not any(m["strong"] for m in matches)


def test_ordinal_rewrite_only_for_genuine_followups():
    # Regression: the ordinal follow-up rewrite searched for
    # "third" anywhere, so "Explain Newton's third law" became
    # "Class 9 physics chapter 3 exercise ... question 3" and the
    # heading index never produced the p.85 citation. Ordinal
    # concept questions must pass through untouched, in English,
    # Bangla (both য় spellings) and Banglish.
    import asyncio

    from core.chat.intent import rewrite_conversational_query

    history = [
        {"role": "user", "content": "Class 9 math chapter 3 exercise 3.1 question 1"}
    ]
    scope = {
        "class_level": 9,
        "subject": "math",
        "chapter": 3,
        "exercise_label": "অনুশীলনী ৩.১",
    }

    async def run(q, hist=history, sc=scope):
        return await rewrite_conversational_query(
            q, history_messages=hist, effective_scope=sc
        )

    for q in [
        "Explain Newton's third law",
        "What is Newton's third law?",
        "নিউটনের তৃতীয় সূত্র ব্যাখ্যা করো",
        "নিউটনের তৃতীয় সূত্র ব্যাখ্যা করো",
        "newtoner tritiyo sutro bujhiye dao",
        "Explain the second law of thermodynamics",
        "third law of motion ki?",
        "প্রথম সূত্রটা বুঝিয়ে দাও",
    ]:
        assert asyncio.run(run(q)) == q, q

    # Genuine ordinal follow-ups still rewrite to the scoped exercise.
    for q, n in [
        ("and the second one?", 2),
        ("explain the third one", 3),
        ("and question 3?", 3),
        ("দ্বিতীয়টি?", 2),
        ("তৃতীয়টা বলো", 3),
    ]:
        out = asyncio.run(run(q))
        assert out.endswith(f"question {n}"), (q, out)
        assert "chapter 3" in out, (q, out)

    # No history / no exercise scope: never fabricate a math exercise.
    assert asyncio.run(run("and the second one?", hist=None)) == "and the second one?"
    assert (
        asyncio.run(run("and the second one?", sc={"class_level": 9}))
        == "and the second one?"
    )
