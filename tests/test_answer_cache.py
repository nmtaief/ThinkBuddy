"""Buddy answer cache safe rules (2026-12-23 user-approved)."""

import asyncio

from core.chat import answer_cache as ac

ANSWER = (
    "Coulomb's law: F = k q1 q2 / r^2. The force grows with both charges "
    "and falls with the square of the distance between them, acting "
    "along the line joining the two point charges in vacuum or air."
)


def _scope(**kw):
    base = dict(class_level=9, subject="physics", language="en",
                register="friendly", length="standard",
                intent="concept_general")
    base.update(kw)
    return ac.make_scope(**base)


def _run(coro):
    return asyncio.get_event_loop_policy().new_event_loop().run_until_complete(coro)


def test_exact_hit_and_scope_misses():
    async def go():
        await ac.purge()
        s = _scope()
        q = "Can you please explain me the formula of coulomb"
        assert await ac.lookup(s, q) is None
        assert await ac.store(s, q, answer=ANSWER, citations=[],
                              confidence=0.9, tokens_in=700, tokens_out=200)
        hit = await ac.lookup(s, q)
        assert hit and hit["cache"] == "exact" and hit["answer"] == ANSWER
        # Different class / language / length must miss.
        assert await ac.lookup(_scope(class_level=8), q) is None
        assert await ac.lookup(_scope(language="bn"), q) is None
        assert await ac.lookup(_scope(length="brief"), q) is None
        st = await ac.stats()
        assert st["hits"] == 1 and st["saved_tokens"] == 900
        assert st["saved_cost_bdt"] >= 0
    _run(go())


def test_near_duplicate_and_number_change_miss():
    async def go():
        await ac.purge()
        s = _scope(subject="math", intent="textbook_topic")
        q = "Solve the equation 2x plus 5 equals 15 step by step please"
        await ac.store(s, q, answer=ANSWER, citations=[],
                       confidence=0.9, tokens_in=900, tokens_out=200)
        near = await ac.lookup(
            s, "Solve equation 2x plus 5 equals 15 step by step please")
        assert near and near["cache"] in ("exact", "near")
        changed = await ac.lookup(
            s, "Solve the equation 2x plus 5 equals 25 step by step please")
        assert changed is None  # number changed: never a hit
    _run(go())


def test_never_cache_personal_followup_homework():
    assert not ac.is_cacheable_question("bujhlam na", is_followup=True)
    assert not ac.is_cacheable_question("in bangla", is_followup=True)
    assert not ac.is_cacheable_question(
        "My name is Rahim, explain photosynthesis please")
    assert not ac.is_cacheable_question(
        "Do my homework question about photosynthesis please")
    assert not ac.is_cacheable_question(
        "Explain photosynthesis from this photo", has_image=True)
    assert ac.is_cacheable_question("What is photosynthesis?")
    assert not ac.answer_is_cacheable("Note: not from your textbook — x" * 5, 0.9)
    assert not ac.answer_is_cacheable(ANSWER, 0.2)  # low confidence
