"""Study notes dataset/API unit tests (no DB, no network, no AI spend).

Covers manifest/meta, summary filtering (class 10 -> 9-10 shard),
lazy shard detail, excerpt matching for the daily note, quiz-mistake
collection, and DeepSeek polish fallback/cache/quota seams with a
fake gateway (never a real DeepSeek call).
"""

from __future__ import annotations

import uuid
from datetime import date
from types import SimpleNamespace

import pytest

from core.planner.study_loop_router import AttemptIn, QuestionIn, collect_mistakes
from core.revision import study_notes as sn
from core.revision.daily_notes import build_note


def test_manifest_counts_and_meta():
    manifest = sn.load_manifest()
    assert manifest["note_count"] == 6792
    assert manifest["by_class"] == {"6": 915, "7": 1078, "8": 1217, "9": 3582}
    assert manifest["thin_count"] == 1343
    meta = sn.meta_payload(9)
    assert meta["total"] == 6792
    assert meta["structure_class"] == 9
    assert "physics" in meta["structure"]
    assert meta["structure"]["physics"][0]["parts"]
    # Class 10 reads the shared 9-10 structure.
    assert sn.meta_payload(10)["structure_class"] == 9


def test_filter_summaries_never_carries_markdown():
    rows = sn.filter_summaries(9, "physics")
    assert len(rows) == 215
    assert all("markdown" not in r for r in rows)
    assert len(sn.filter_summaries(10, "physics")) == 215
    assert sn.filter_summaries(6, "physics") == []
    chapter = rows[0]["chapter"]
    by_chapter = sn.filter_summaries(9, "physics", chapter=chapter)
    assert by_chapter and all(r["chapter"] == chapter for r in by_chapter)
    by_part = sn.filter_summaries(9, "physics", part=rows[0]["part"])
    assert by_part and all(rows[0]["part"].lower() in r["part"].lower()
                           for r in by_part)
    assert sn.filter_summaries(9, q="zzzz-not-a-topic") == []


def test_detail_loads_one_shard_lazily():
    sn._SHARD_CACHE.clear()
    summary = sn.filter_summaries(6, "math")[0]
    note = sn.get_note(summary["id"])
    assert note is not None
    assert note["markdown"].startswith("#")
    assert note["source_pages"]
    assert list(sn._SHARD_CACHE) == [6]  # only that class decoded
    assert sn.get_note("c6-math-doesnotexist") is None


def test_excerpt_and_topic_matching():
    summary = sn.filter_summaries(9, "physics")[0]
    matched = sn.match_note_for_topic(
        {"title": summary["chapter"], "subject": "physics"}, 9)
    assert matched is not None and matched["subject"] == "physics"
    assert sn.match_note_for_topic(
        {"title": "zzzz", "subject": "physics"}, 9) is None
    excerpts = sn.matched_note_excerpts(
        [{"title": summary["chapter"], "subject": "physics"}], 9, limit=3)
    assert len(excerpts) == 1
    assert excerpts[0]["note_id"]
    assert excerpts[0]["excerpt"]


def test_collect_mistakes_caps_and_dedupes():
    payload = AttemptIn(topic_id="t1", attempt_id="a1", questions=[
        QuestionIn(correct=False, question_id="q1", subject="physics",
                   chapter="Chapter", stem="Wrong one?"),
        QuestionIn(correct=True, question_id="q2", stem="Right"),
        QuestionIn(correct=False),  # old client: metadata from topic
    ])
    topic = {"subject": "Physics", "subject_slug": "physics",
             "title": "Chapter"}
    mistakes = collect_mistakes([], payload, topic, date(2026, 12, 23))
    assert len(mistakes) == 2
    assert mistakes[0]["stem"] == "Wrong one?"
    assert mistakes[1]["subject"] == "physics"
    again = collect_mistakes(mistakes, payload, topic, date(2026, 12, 23))
    assert len(again) == 2  # same attempt retry never double-counts
    many = collect_mistakes(
        [{"stem": str(i)} for i in range(60)], payload, topic,
        date(2026, 12, 23))
    assert len(many) == 50


def test_daily_note_embeds_excerpts_and_mistakes():
    summary = sn.filter_summaries(9, "physics")[0]
    state = {"topics": [{
        "id": "t1", "title": summary["chapter"], "subject": "physics",
        "subject_slug": "physics", "score": 30, "answered": 10}]}
    note = build_note(
        student_id=uuid.uuid4(), display_name="Test", class_level=9,
        locale="en", today=date(2026, 12, 23), state=state, progress=[],
        mistakes=[{"question_id": "q1", "subject": "physics",
                   "chapter": summary["chapter"], "stem": "Wrong one?",
                   "date": "2026-12-22"}])
    assert "Study notes for today" in note["markdown"]
    assert "note_id:" in note["markdown"]
    assert "Recent quiz mistakes" in note["markdown"]
    assert "Wrong one?" in note["markdown"]
    assert note["sections"]["study_notes"]
    assert note["sections"]["quiz_mistakes"][0]["note_id"]
    assert note["ai_tokens"] == 0


class _FakeResult:
    def scalar_one_or_none(self):
        return None


class _FakeDB:
    def __init__(self):
        self.added = []
        self.commits = 0

    async def execute(self, _stmt):
        return _FakeResult()

    def add(self, row):
        self.added.append(row)

    async def flush(self):
        pass

    async def commit(self):
        self.commits += 1

    async def rollback(self):
        pass


def _user(is_demo=False):
    return SimpleNamespace(id=uuid.uuid4(), role="student",
                           is_demo=is_demo, locale="en", class_level=9)


@pytest.mark.asyncio
async def test_polish_demo_cached_only_and_fallback(monkeypatch):
    summary = sn.filter_summaries(9, "physics")[0]
    sn._POLISH_MEM_CACHE.clear()

    async def no_gateway(_db):
        return None

    monkeypatch.setattr(sn, "_resolve_gateway", no_gateway)
    demo = await sn.polish_study_note(
        summary["id"], sn.PolishIn(lang="en"), _user(is_demo=True), _FakeDB())
    assert demo["polished"] is False
    assert demo["fallback_reason"] == "demo_cached_only"
    assert demo["markdown"]  # original note, honestly labelled

    real = await sn.polish_study_note(
        summary["id"], sn.PolishIn(lang="en"), _user(), _FakeDB())
    assert real["polished"] is False
    assert real["fallback_reason"] == "no_llm_configured"


@pytest.mark.asyncio
async def test_polish_success_then_cache_hit(monkeypatch):
    summary = next(s for s in sn.filter_summaries(9, "physics")
                   if not s["thin"])
    sn._POLISH_MEM_CACHE.clear()
    calls = {"n": 0}

    class FakeGateway:
        primary_model = "deepseek-chat"
        api_base = "https://api.deepseek.com"

        async def generate_chat(self, messages, timeout=None, max_tokens=None):
            calls["n"] += 1
            assert max_tokens is not None and max_tokens <= 800
            original = messages[1]["content"]
            return SimpleNamespace(
                content=original + "\n\nPolished.", model="deepseek-chat",
                tokens_in=100, tokens_out=50)

    async def gateway(_db):
        return FakeGateway()

    monkeypatch.setattr(sn, "_resolve_gateway", gateway)
    # Keep the test off Redis: in-process cache only.
    async def mem_get(key):
        return sn._POLISH_MEM_CACHE.get(key)

    async def mem_put(key, value):
        sn._cache_put_mem(key, value)

    monkeypatch.setattr(sn, "_cache_get", mem_get)
    monkeypatch.setattr(sn, "_cache_put", mem_put)

    first = await sn.polish_study_note(
        summary["id"], sn.PolishIn(lang="en"), _user(), _FakeDB())
    assert first["polished"] is True and first["cached"] is False
    assert first["tokens_in"] == 100
    assert first["quota"]["used_today"] == 1

    second = await sn.polish_study_note(
        summary["id"], sn.PolishIn(lang="en"), _user(), _FakeDB())
    assert second["polished"] is True and second["cached"] is True
    assert second["tokens_in"] == 0 and second["cost_usd"] == 0.0
    assert calls["n"] == 1  # second polish was free from cache
    sn._POLISH_MEM_CACHE.clear()


def test_polish_token_cap_env(monkeypatch):
    monkeypatch.setenv("NOTES_POLISH_MAX_TOKENS", "5000")
    assert sn.polish_max_tokens() == 800
    monkeypatch.setenv("NOTES_POLISH_MAX_TOKENS", "abc")
    assert sn.polish_max_tokens() == 600
