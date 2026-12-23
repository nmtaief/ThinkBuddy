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
    # Topper-format note: today's topic/part, practice from mistakes,
    # and no raw note_id junk in the student-facing markdown.
    assert "Today's topics" in note["markdown"]
    assert summary["chapter"] in note["markdown"]
    assert "note_id:" not in note["markdown"]
    assert "Practice" in note["markdown"]
    assert "Wrong one?" in note["markdown"]
    assert note["sections"]["study_notes"]
    assert note["sections"]["quiz_mistakes"][0]["stem"] == "Wrong one?"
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


# --- Daily-note personal layer (capped DeepSeek) ---
from core.revision import daily_notes as dn


def _personal_note():
    return {"markdown": "# Daily note\nAlgebra excerpt.",
            "sections": {"tasks": [{"title": "Algebra", "subject": "math",
                                    "kind": "study", "reason": "weak"}],
                         "weak_topics": [{"title": "Algebra",
                                          "subject": "math", "score": 38}]}}


def _personal_state():
    return {"topics": [
        {"title": "Algebra", "subject": "math", "score": 38, "answered": 10},
        {"title": "Geometry", "subject": "math", "score": 90, "answered": 12}],
        "nightly": {"signals": {"chat": {"repetitive": [
            {"question": "sign rule?", "count": 3}]}}}}


def test_personal_signals_hash_and_input_budget():
    signals = dn.personal_signals(
        state=_personal_state(),
        mistakes=[{"subject": "math", "chapter": "Algebra",
                   "stem": "3x-(2x-5)?", "date": "2026-12-22"}],
        tasks=_personal_note()["sections"]["tasks"],
        weak=[{"title": "Algebra", "subject": "math", "score": 38}],
        locale="en")
    assert signals["strong_topics"][0]["title"] == "Geometry"
    assert signals["repeated_questions"][0]["count"] == 3
    h1 = dn.personal_data_hash(signals, "bullet", date(2026, 12, 23))
    assert h1 == dn.personal_data_hash(signals, "bullet", date(2026, 12, 23))
    assert h1 != dn.personal_data_hash(signals, "short", date(2026, 12, 23))
    msgs = dn.personal_messages(signals, "x" * 9000, "example", "en")
    assert len(msgs[1]["content"]) <= dn.PERSONAL_INPUT_CHAR_BUDGET
    assert "Your focus today" in msgs[0]["content"]
    cost = dn.estimate_personal_cost(1500, 600)
    assert 0.05 < cost["cost_bdt"] < 0.15  # ~৳0.08-0.12 target band


@pytest.mark.asyncio
async def test_personal_demo_sample_no_spend(monkeypatch):
    async def boom(_db):
        raise AssertionError("demo must not call gateway")
    monkeypatch.setattr(dn, "_resolve_gateway", boom)
    out = await dn._personal_layer(
        _FakeDB(), current_user=_user(is_demo=True),
        target_id=_user(is_demo=True).id, row=None, state=None,
        mistakes=[], note=_personal_note(), today=date(2026, 12, 23),
        style="bullet")
    # target != user id above would be viewer path; use same user:
    user = _user(is_demo=True)
    out = await dn._personal_layer(
        _FakeDB(), current_user=user, target_id=user.id, row=None,
        state=None, mistakes=[], note=_personal_note(),
        today=date(2026, 12, 23), style="bullet")
    assert out["generated_by"] == "demo_sample"
    assert out["tokens_in"] == 0 and out["cost_bdt"] == 0.0
    assert out["markdown"]


@pytest.mark.asyncio
async def test_personal_success_cache_and_daily_cap(monkeypatch):
    calls = {"n": 0}

    class FakeGateway:
        primary_model = "deepseek-chat"
        api_base = "https://api.deepseek.com"

        async def generate_chat(self, messages, timeout=None, max_tokens=None):
            calls["n"] += 1
            assert max_tokens is not None and max_tokens <= 600
            return SimpleNamespace(
                content="## Weakness focus\n- Algebra 38/100.\n"
                        "## Extra practice\n- Simplify 3x-(2x-5)=x+5.\n"
                        "## Skip for now\n- Geometry.",
                model="deepseek-chat", tokens_in=1200, tokens_out=300)

    async def gateway(_db):
        return FakeGateway()
    monkeypatch.setattr(dn, "_resolve_gateway", gateway)

    class Row:
        ai_adjustments = {}
    row = Row()

    class DB(_FakeDB):
        async def execute(self, _stmt):
            return SimpleNamespace(scalar_one_or_none=lambda: row)
    user = _user()
    kwargs = dict(current_user=user, target_id=user.id, row=row,
                  state=_personal_state(), mistakes=[],
                  note=_personal_note(), today=date(2026, 12, 23),
                  style="bullet")
    first = await dn._personal_layer(DB(), **kwargs)
    assert first["generated_by"] == "deepseek" and not first["cached"]
    assert first["quota"]["used_today"] == 1
    assert 0 < first["cost_bdt"] < 0.15
    second = await dn._personal_layer(DB(), **kwargs)
    assert second["cached"] is True and second["cost_bdt"] == 0.0
    assert calls["n"] == 1  # same hash: free from cache
    # Style change = new hash = one more paid generation, then cap at 3.
    for style in ("short", "example"):
        out = await dn._personal_layer(DB(), **{**kwargs, "style": style})
        assert out["generated_by"] == "deepseek"
    capped = await dn._personal_layer(
        DB(), **{**kwargs, "style": "simple_bn"})
    assert capped["fallback_reason"] == "daily_limit_reached"
    assert capped["markdown"] == ""  # deterministic base note still shown
    assert calls["n"] == 3


def test_personal_token_cap_env(monkeypatch):
    monkeypatch.setenv("DAILY_NOTE_PERSONAL_MAX_TOKENS", "5000")
    assert dn.personal_max_tokens() == 600


def test_daily_note_is_beautiful_topic_note_not_report():
    import uuid as _uuid
    from core.revision.daily_notes import build_note, parse_note_sections
    demo = build_note(student_id=_uuid.uuid4(), display_name="Tahmid",
                      class_level=8, locale="en", today=date(2026, 12, 23),
                      state=None, progress=[], is_demo_sample=True)
    md = demo["markdown"]
    for needle in ("Why these topics today", "Core concepts",
                   "Definitions & formulas", "Worked example",
                   "Common mistakes", "Quick revision",
                   "Practice — try before you peek", "<details>"):
        assert needle in md, needle
    assert "note_id:" not in md and "Progress" not in md
    assert "Algebraic formulas" in md and "(a + b)²" in md
    short = build_note(student_id=_uuid.uuid4(), display_name="",
                       class_level=8, locale="en", today=date(2026, 12, 23),
                       state=None, progress=[], is_demo_sample=True,
                       style="short")
    assert len(short["markdown"]) < len(md)
    sections = parse_note_sections(
        "## Key concepts\n- A good long concept bullet here for students.\n"
        "- ⚠️ Generic study warning (not from the textbook): junk junk.\n"
        "## Common mistakes\n- Forgetting the middle term in expansions.\n")
    assert len(sections["core"]) == 1 and len(sections["mistakes"]) == 1


def test_daily_note_teacher_depth_definitions_never_empty():
    import uuid as _uuid
    from core.revision.daily_notes import _teacher_enrich, build_note
    demo = build_note(student_id=_uuid.uuid4(), display_name="Tahmid",
                      class_level=8, locale="en", today=date(2026, 12, 23),
                      state=None, progress=[], is_demo_sample=True)
    md = demo["markdown"]
    # Proper definition, symbols, intuition, memory trick, step example.
    assert "force acting on each unit area" in md
    assert "Symbol: P = pressure (Pa)" in md
    assert "Teacher's intuition" in md and "Memory trick" in md
    assert "Step 1" in md and len(md) > 3800
    bn = build_note(student_id=_uuid.uuid4(), display_name="",
                    class_level=8, locale="bn", today=date(2026, 12, 23),
                    state=None, progress=[], is_demo_sample=True)
    assert "প্রতি একক ক্ষেত্রফলের উপর" in bn["markdown"]
    assert "মনে রাখার কৌশল" in bn["markdown"]
    # Short style still keeps complete definitions for both topics.
    short = build_note(student_id=_uuid.uuid4(), display_name="",
                       class_level=8, locale="en", today=date(2026, 12, 23),
                       state=None, progress=[], is_demo_sample=True,
                       style="short")
    assert "force acting on each unit area" in short["markdown"]
    assert "Algebraic formulas" in short["markdown"]
    # Enrichment: definition section is never empty.
    sec = _teacher_enrich(
        {"core": [], "defs": ["P = F / A is the formula to use here."],
         "example": [], "mistakes": [], "revision": []},
        "Force and pressure", "Science", True)
    assert any("each unit area" in d for d in sec["defs"])
    assert sec["intuition"] and sec["memory"]
    sec2 = _teacher_enrich(
        {"core": ["A long enough core concept bullet for students."],
         "defs": [], "example": [], "mistakes": [], "revision": []},
        "Unknown topic", "Math", True)
    assert sec2["defs"]


@pytest.mark.asyncio
async def test_personal_no_signals_no_paid_call(monkeypatch):
    """Setup-incomplete student: no paid generic personal layer."""
    async def boom(_db):
        raise AssertionError("must not call gateway with no signals")
    monkeypatch.setattr(dn, "_resolve_gateway", boom)
    user = _user()
    note = {"sections": {"tasks": [], "weak_topics": [], "topper_parts": []}}
    out = await dn._personal_layer(
        _FakeDB(), current_user=user, target_id=user.id, row=None,
        state=None, mistakes=[], note=note,
        today=date(2026, 12, 23), style="bullet")
    assert out["fallback_reason"] == "no_student_signals"
    assert out["tokens_in"] == 0 and out["cost_bdt"] == 0.0
