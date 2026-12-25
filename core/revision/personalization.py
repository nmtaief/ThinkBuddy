"""Student-personalized Revision: group subjects + routine-matched order.

Science student must never get Accounting cards/notes, Commerce never
Physics. The student's own selected syllabus subjects (study-loop
topics) are authoritative; without a setup, the group subject map for
their class applies. Class 6-8 is general (no group split).

Study Notes ordering: revision due > studied today/yesterday >
  routine > shaky. Quick Revision (revision_only): full revision
  only 7+ days after studying; already-studied = light revision.
Nothing outside the student's subjects is ever used as filler.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

_COMMON = {
    "bangla",
    "bangla_grammar",
    "english",
    "english_grammar",
    "math",
    "ict",
    "bgs",
    "islam",
    "hindu",
    "buddhist",
    "christian",
    "physical_education",
    "career",
    "arts",
    "agriculture",
    "home_science",
}
_GENERAL_6_8 = _COMMON | {"science", "geography", "history"}
_SCIENCE = _COMMON | {"higher_math", "physics", "chemistry", "biology", "science"}
_COMMERCE = _COMMON | {"accounting", "finance", "business", "business_org", "economics", "aptitude"}
_ARTS = _COMMON | {"economics", "civics", "history", "geography", "logic", "sociology"}
# Admission: group subjects + GK/aptitude for every track.
_ADMISSION_EXTRA = {"gk", "aptitude", "general_knowledge"}

_GROUP_MAP = {
    "science": _SCIENCE,
    "commerce": _COMMERCE,
    "business_studies": _COMMERCE,
    "arts": _ARTS,
    "humanities": _ARTS,
}


def norm_slug(subject: Any) -> str:
    from core.curriculum.nctb_subjects import normalize_subject_slug

    return normalize_subject_slug(str(subject or "")) or ""


def group_subjects(class_level: int | None, group: str | None) -> set[str] | None:
    """Allowed subject slugs for class+group; None = no restriction
    (unknown class/group — honest browse, still class-filtered)."""
    cls = class_level or 0
    if 6 <= cls <= 8:
        return set(_GENERAL_6_8)
    allowed = _GROUP_MAP.get(str(group or "").lower())
    if allowed is None:
        return None
    allowed = set(allowed)
    if cls >= 13:
        allowed |= _ADMISSION_EXTRA
    if cls >= 11:
        allowed.discard("science")  # HSC has Physics/Chemistry/Biology
        allowed.discard("bgs")
    return allowed


def allowed_subjects(
    state: dict[str, Any] | None, class_level: int | None = None
) -> set[str] | None:
    """Selected syllabus subjects win; else group map; else None."""
    if state:
        # Saved selection (written on every study-loop save) is the
        # single source routine/revision/practice share; topics are
        # the fallback for states saved before it existed.
        selected = {norm_slug(x) for x in state.get("selected_subject_slugs") or []}
        if not selected:
            selected = {
                norm_slug(t.get("subject_slug") or t.get("subject"))
                for t in state.get("topics") or []
            }
        selected.discard("")
        # Only trust the selection when it covers the student's class;
        # browsing another class falls back to the group map.
        if selected and (
            class_level is None
            or class_level == state.get("class_level")
            or (class_level in (9, 10) and state.get("class_level") in (9, 10))
        ):
            return selected
        return group_subjects(class_level or state.get("class_level"), state.get("group"))
    return group_subjects(class_level, None)


def subject_allowed(subject: Any, allowed: set[str] | None) -> bool:
    if allowed is None:
        return True
    slug = norm_slug(subject)
    if not slug:
        return False
    return any(slug == a or slug.startswith(a + "_") or a.startswith(slug + "_") for a in allowed)


def routine_targets(
    state: dict[str, Any] | None, today: date, revision_only: bool = False
) -> list[dict[str, Any]]:
    """Ordered match targets with basis + weight (strongest first)."""
    if not state:
        return []
    from core.planner import study_loop as loop

    targets: list[dict[str, Any]] = []

    def add(topic: dict[str, Any], basis: str, weight: int) -> None:
        targets.append({**topic, "_basis": basis, "_weight": weight})

    topics = list(state.get("topics") or [])
    for t in topics:
        due = t.get("revision_due")
        if due and date.fromisoformat(str(due)) <= today:
            if revision_only and not loop.revision_full_eligible(t, today):
                continue
            add(t, "revision_due", 100)
    if revision_only:
        # Already studied before the 7-day mark: light revision only.
        for t in topics:
            if loop.already_studied(t) and not loop.revision_full_eligible(t, today):
                add(t, "already_studied_light", 60)
        return targets
    for t in topics:
        if str(t.get("last_studied") or "") == today.isoformat():
            add(t, "studied_today", 95)
    yesterday = today - timedelta(days=1)
    for t in topics:
        if str(t.get("last_studied") or "") == yesterday.isoformat():
            add(t, "studied_yesterday", 90)
    try:
        # Yesterday's routine (what they were meant to study) + today +
        # upcoming week, from the same deterministic routine builder.
        routine = loop.build_routine(state, yesterday, days=9)
    except Exception:
        routine = []
    for day in routine:
        d = date.fromisoformat(str(day.get("date")))
        if d == yesterday:
            basis, weight = "yesterday_routine", 85
        elif d == today:
            basis, weight = "today_routine", 80
        elif d > today:
            basis, weight = "upcoming_routine", 50
        else:
            continue
        for task in day.get("tasks") or []:
            if task.get("kind") in ("study", "revision"):
                add(task, basis, weight)
    for t in topics:
        if t.get("mark") == "shaky":
            add(t, "shaky", 40)
    return targets


def match_score(
    item: dict[str, Any], targets: list[dict[str, Any]], class_level: int | None
) -> tuple[int, str | None]:
    """Best (score, basis) of a card/note against routine targets.

    Subject must be compatible; chapter/topic title must actually
    match (exact/containment via the curriculum title bridge)."""
    from core.curriculum.nctb_subjects import (
        chapter_number_score,
        parse_chapter_number,
        title_match_score,
        topic_title_candidates,
    )

    item_subject = norm_slug(item.get("subject"))
    best_score, best_basis = 0, None
    for t in targets:
        t_subject = norm_slug(t.get("subject_slug") or t.get("subject"))
        if (
            t_subject
            and item_subject
            and not (
                t_subject == item_subject
                or item_subject.startswith(t_subject + "_")
                or t_subject.startswith(item_subject + "_")
            )
        ):
            continue
        candidates = topic_title_candidates(t, class_level)
        score = title_match_score(
            candidates,
            str(item.get("chapter") or ""),
            [item.get("topic"), item.get("part"), item.get("title")],
        )
        number = parse_chapter_number(
            t.get("topic_id") or t.get("id"),
            t.get("chapter") or t.get("title"),
            t.get("chapter_number"),
        )
        score += chapter_number_score(number, item.get("chapter_number"), item.get("chapter"))
        if score <= 0:
            continue
        total = int(t.get("_weight") or 0) + min(score, 30)
        if total > best_score:
            best_score, best_basis = total, t.get("_basis")
    return best_score, best_basis


def order_personalized(
    items: list[dict[str, Any]],
    state: dict[str, Any] | None,
    class_level: int | None,
    today: date,
    revision_only: bool = False,
) -> list[dict[str, Any]]:
    """Attach _match_score/_basis and sort strongest basis first."""
    targets = routine_targets(state, today, revision_only=revision_only)
    if not targets:
        return items
    # Bucket targets by subject so big note lists stay fast.
    by_subject: dict[str, list[dict[str, Any]]] = {}
    for t in targets:
        by_subject.setdefault(norm_slug(t.get("subject_slug") or t.get("subject")), []).append(t)
    scored = []
    for item in items:
        slug = norm_slug(item.get("subject"))
        pool = [
            t
            for s, ts in by_subject.items()
            if not s or s == slug or slug.startswith(s + "_") or s.startswith(slug + "_")
            for t in ts
        ]
        score, basis = match_score(item, pool, class_level) if pool else (0, None)
        scored.append({**item, "_match_score": score, "_basis": basis})
    scored.sort(key=lambda x: -x["_match_score"])
    return scored


async def load_state(db: Any, student_id: Any) -> dict[str, Any] | None:
    """Student's study-loop state (own syllabus/group/routine), or None.

    Fallback: onboarding saves class+group on StudentProfile before the
    wizard's separate study-loop setup call. If that call fails, the
    student must still never get another group's cards/notes (live bug:
    Class 9 Science onboarding-only account got Accounting revision,
    group=None, personalized=False). Synthesize a minimal state from
    the profile so group filtering always applies.
    """
    try:
        from sqlalchemy import select

        from core.planner.models import StudentStudySettings

        row = (
            await db.execute(
                select(StudentStudySettings).where(StudentStudySettings.student_id == student_id)
            )
        ).scalar_one_or_none()
        state: dict[str, Any] | None = (
            (row.ai_adjustments or {}).get("study_loop_v1") if row else None
        )
        if state and state.get("group"):
            return state
        from core.families.models import StudentProfile

        profile = (
            await db.execute(select(StudentProfile).where(StudentProfile.user_id == student_id))
        ).scalar_one_or_none()
        if profile is None:
            return state
        merged = dict(state or {})
        merged.setdefault("class_level", profile.class_level)
        if profile.group:
            merged["group"] = profile.group
        merged.setdefault("topics", [])
        return merged
    except Exception:
        return None
