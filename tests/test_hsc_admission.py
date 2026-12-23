"""HSC + admission v2: sharded original dataset, legal provenance."""
from core.hsc.router import (hsc_card_by_id, hsc_cards, hsc_heading_hint,
                             hsc_note_by_id, hsc_notes, hsc_questions,
                             load_hsc, load_manifest)


def test_dataset_counts_and_provenance():
    man = load_manifest()
    assert man["counts"]["notes"] >= 600
    assert man["counts"]["cards"] >= 600
    assert man["counts"]["questions"] >= 2000
    assert "No private HSC" in man["provenance"]
    chapters = sum(len(v) for g in man["papers"].values() for v in g.values())
    assert chapters >= 200
    assert {t["id"] for t in man["tracks"]} >= {"medical", "gst", "du", "buet"}
    assert len(man["shards"]) >= 12


def test_class_and_subject_filters():
    assert len(hsc_notes(11, "physics")) >= 40
    assert len(hsc_notes(12, "biology")) >= 40
    assert hsc_cards(13)
    qs = hsc_questions(13, "biology", limit=20, format="mcq")
    assert len(qs) == 20 and all(q["class_level"] == 13 for q in qs)
    short = hsc_questions(11, "chemistry", limit=5, format="short")
    assert short and all(q["format"] == "short_answer" for q in short)
    for q in load_hsc()["questions"]:
        if q["format"] == "mcq":
            assert 0 <= q["correct_index"] < len(q["options"]) == 4
            assert len(set(q["options"])) == 4


def test_shard_lookup_and_heading():
    note = hsc_notes(11, "physics")[0]
    assert hsc_note_by_id(note["id"])["id"] == note["id"]
    card = hsc_cards(11, "physics")[0]
    assert hsc_card_by_id(card["id"])["id"] == card["id"]
    assert "HSC" in hsc_heading_hint("explain dot and cross product", class_level=11)
    # HSC context never leaks into a Class 6-10 answer.
    assert hsc_heading_hint("explain dot and cross product", class_level=8) == ""


def test_hsc_context_for_buddy():
    from core.hsc.router import hsc_context
    ctx = hsc_context("HSC physics dot and cross product", class_level=11, subject="physics")
    assert "Matched HSC syllabus topics" in ctx
    assert "syllabus chapters" in ctx
    adm = hsc_context("medical admission biology cell", class_level=13, subject="biology")
    assert "Admission pattern" in adm and "Medical" in adm


def test_phase3_universities_board_and_targets():
    man = load_manifest()
    assert len(man["universities"]) >= 35
    assert {t["id"] for t in man["tracks"]} >= {"du-iba", "nsu", "bracu", "ewu", "aiub", "uap", "diu"}
    assert man["board_pattern"]["cq_parts"]["gha_higher_ability"] == 4
    cq = hsc_questions(11, "physics", limit=20, format="creative_part", board=True)
    assert cq and all(q["format"] == "creative_part" and q["board"] for q in cq)
    actual = [q for q in load_hsc()["questions"] if q.get("source", "").startswith("actual-")]
    assert len(actual) >= 50
    assert any(q.get("board_name") == "Dhaka" and q.get("year") == 2024 for q in actual)
    iba = hsc_questions(13, "aptitude", limit=20, format="mcq", target="du-iba")
    assert iba and all("du-iba" in q["targets"] for q in iba)
