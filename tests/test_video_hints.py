from core.chat.video_hints import meta, search_video_hints, video_hint_text


def test_meta_coverage():
    m = meta()
    assert m["videos_checked"] == 140
    assert m["transcripts_obtained"] == 0
    assert m["entries"] >= 40
    assert m["sources"] >= 100


def test_search_matches_topic_and_provenance():
    rows = search_video_hints("periodic table electron configuration", 9, "chemistry")
    assert rows and rows[0]["subject"] == "chemistry"
    assert rows[0]["sources"][0]["url"].startswith("http")


def test_hint_text_never_attributes():
    text = video_hint_text("osmosis diffusion", 9, "biology")
    assert "never mention videos" in text
    assert "youtube" not in text.lower()
