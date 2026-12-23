from core.hsc.router import load_nctb_books, search_nctb_books, hsc_context


def test_nctb_index_counts():
    data = load_nctb_books()
    assert data["counts"] == {"entries": 36, "bangla": 18, "english": 12, "ict": 6}
    assert all(e["citation"].startswith("NCTB HSC") for e in data["entries"])


def test_search_by_chapter_number_and_name():
    assert search_nctb_books("HSC ICT chapter 3 number system", subject="ict")[0]["chapter_no"] == 3
    assert search_nctb_books("English for Today unit 5 adolescence", subject="english")[0]["chapter_no"] == 5
    assert search_nctb_books("HSC সাহিত্যপাঠ অপরিচিতা", subject="bangla")[0]["chapter"] == "অপরিচিতা"
    assert search_nctb_books("HSC লালসালু মজিদ", subject="bangla")[0]["chapter_no"] == 17


def test_context_cites_nctb_without_page():
    ctx = hsc_context("HSC ICT অধ্যায় ৩ সংখ্যা পদ্ধতি বুঝিয়ে দাও", class_level=11, subject="ict")
    assert "NCTB HSC" in ctx and "never invent a page" in ctx
