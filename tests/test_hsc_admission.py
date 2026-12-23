"""HSC + admission phase 1: original dataset, legal provenance."""
from core.hsc.router import hsc_cards, hsc_heading_hint, hsc_notes, hsc_questions, load_hsc


def test_dataset_counts_and_provenance():
    data = load_hsc()
    assert len(data["notes"]) >= 40
    assert len(data["cards"]) >= 40
    assert len(data["questions"]) >= 70
    assert "No private HSC" in data["provenance"]
    chapters = sum(len(v) for g in data["papers"].values() for v in g.values())
    assert chapters >= 200
    assert {t["id"] for t in data["tracks"]} >= {"medical", "gst", "du", "buet"}


def test_class_filters():
    assert hsc_notes(11)
    assert hsc_cards(13)
    qs = hsc_questions(13, limit=5)
    assert qs and all(q["class_level"] == 13 for q in qs)
    for q in load_hsc()["questions"]:
        assert 0 <= q["correct_index"] < len(q["options"]) == 4


def test_heading_hint():
    assert "HSC" in hsc_heading_hint("explain dot and cross product")
