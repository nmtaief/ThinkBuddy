"""Exact math exercise index: OCR-corrupted question numbers renumbered."""
from core.chat.math_exercise_index import index_meta, lookup_exercise


def test_index_coverage():
    meta = index_meta()
    assert meta["total"] > 1000
    for book in ("class6_math", "class7_math", "class8_math",
                 "class9_math", "class9_higher_math"):
        assert meta["by_book"][book] > 100


def test_class8_chapter1_q3_screenshot_case():
    hit = lookup_exercise("Class 8 math boi er chapter 1 er 3 no kore deo", class_level=8)
    assert hit and hit["ex"] == "1" and hit["q"] == 3
    assert "9999" in hit["t"]
    hit8 = lookup_exercise("Class 8 math chapter 1 er 8 no", class_level=8)
    assert hit8 and "বিজোড়" in hit8["t"]


def test_exercise_label_and_higher_math():
    hit = lookup_exercise("class 9 math onushiloni 9.1 er 3 no", class_level=9)
    assert hit and "cot" in hit["t"]
    hit = lookup_exercise("higher math exercise 1.1 question 1", class_level=9)
    assert hit and hit["s"] == "higher_math"


def test_non_math_no_hit():
    assert lookup_exercise("class 8 bangla chapter 1 er 3 no", class_level=8) is None

def test_class9_chapter1_and_hsc():
    hit = lookup_exercise("class 9 math chapter 1 er 3 no kore deo", class_level=9)
    assert hit and hit["ch"] == 1 and "মৌলিক" in hit["t"]
    hit = lookup_exercise("HSC higher math chapter 9 question 1", class_level=11)
    assert hit and hit["b"] == "hsc_higher_math_1st"
    assert index_meta()["by_book"]["hsc_higher_math_2nd"] == 50
