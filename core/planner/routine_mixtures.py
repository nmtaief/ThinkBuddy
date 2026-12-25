"""Saved hard/easy subject mixtures for the weekly routine.

User direction 2026-12-25: the routine must mix ONLY the subjects the
student selected, hard and easy subjects must be balanced against each
other (never hard-hard-hard, never only Math+Physics), and the mixture
must be generated from many candidates and SAVED, not re-rolled blindly.

How it works (deterministic, auditable, 0 tokens):
- Each selected subject gets a load class (hard/medium/easy) from the
  subject itself, adjusted by the student's own measured score: a weak
  subject feels hard for THIS student, a strong one feels easy.
- 2,000 candidate weekly mixtures are generated with a seeded RNG
  (same selection + same week -> same candidates) and scored on:
  coverage of every selected subject in the week's top slots, balanced
  appearances (weak/focus subjects a little more), no hard-after-hard
  adjacency, even daily load, and no subject opening two days in a row.
- The best candidate is saved into the student's study-loop state
  (``routine_mixture``) by the router; ``build_routine`` follows its
  per-day subject order. It is regenerated when the selection, class,
  focus or weak-subject set changes, or after 7 days.

DeepSeek is deliberately not needed here: the nightly planner already
asks DeepSeek for recommendation text, while the mixture itself stays a
fixed formula parents/students can trust (same rule as scoring).
"""

from __future__ import annotations

import hashlib
import random
from datetime import date
from typing import Any

CANDIDATES_EVALUATED = 2000
MIXTURE_VERSION = 1
# Slots that matter each day (study + revision picks); the saved order
# ranks every selected subject, these top slots are what scoring weighs.
TOP_SLOTS = 5

_HARD = {
    "math",
    "higher_math",
    "physics",
    "chemistry",
    "accounting",
    "finance",
    "finance_banking",
    "statistics",
    "economics",
}
_MEDIUM = {
    "biology",
    "science",
    "english",
    "english_grammar",
    "bangla",
    "bangla_grammar",
    "ict",
    "business",
    "business_org",
    "marketing",
    "geography",
    "history",
    "civics",
    "logic",
    "psychology",
}
_EASY = {
    "bgs",
    "religion",
    "islam",
    "hindu",
    "buddhist",
    "christian",
    "agriculture",
    "home_science",
    "arts",
    "career",
    "physical",
    "gk",
    "general_knowledge",
}
_LOAD_VALUE = {"hard": 3, "medium": 2, "easy": 1}


def _norm(subject: Any) -> str:
    try:
        from core.curriculum.nctb_subjects import normalize_subject_slug

        return normalize_subject_slug(subject) or ""
    except Exception:
        return str(subject or "").strip().lower().replace(" ", "_")


def subject_key(topic: dict[str, Any]) -> str:
    return str(topic.get("subject_slug") or topic.get("subject") or "")


def load_class(slug_or_name: Any, avg_score: float | None = None) -> str:
    """Hard/medium/easy for this student: subject base, score-adjusted."""
    slug = _norm(slug_or_name)
    if slug in _HARD:
        level = 3
    elif slug in _EASY:
        level = 1
    else:  # medium set + anything unknown defaults to medium
        level = 2
    if avg_score is not None:
        if avg_score < 40:
            level = min(3, level + 1)  # weak for this student = feels hard
        elif avg_score > 80:
            level = max(1, level - 1)  # strong = feels easy
    return {3: "hard", 2: "medium", 1: "easy"}[level]


def subject_profiles(state: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """One profile per SELECTED subject (topics only exist for selected)."""
    focus = {_norm(f) for f in state.get("focus_subjects") or []}
    focus |= {str(f) for f in state.get("focus_subjects") or []}
    profiles: dict[str, dict[str, Any]] = {}
    for t in state.get("topics") or []:
        key = subject_key(t)
        if not key:
            continue
        p = profiles.setdefault(
            key,
            {
                "key": key,
                "name": t.get("subject"),
                "scores": [],
                "importance": 0.0,
                "weak": 0,
                "answered": 0,
            },
        )
        if t.get("score") is not None:
            p["scores"].append(float(t["score"]))
        p["importance"] = max(p["importance"], float(t.get("exam_importance") or 1.0))
        if float(t.get("score") or 45) < 50:
            p["weak"] += 1
        p["answered"] += int(t.get("answered") or 0)
    for p in profiles.values():
        avg = sum(p["scores"]) / len(p["scores"]) if p["scores"] else None
        p["avg_score"] = round(avg, 1) if avg is not None else None
        # Score adjustment only from MEASURED attempts: a setup seed
        # score (30 = not started) must not make every subject "hard".
        p["load"] = load_class(p["key"], avg if p["answered"] >= 5 else None)
        p["focus"] = p["key"] in focus or _norm(p["key"]) in focus or p["name"] in focus
        # Weekly weight: weak + focus + exam importance earn more slots,
        # but never so much that other selected subjects vanish.
        p["weight"] = (
            10.0
            + (4.0 if p["focus"] else 0.0)
            + min(4.0, 0.5 * p["weak"])
            + 2.0 * max(0.0, p["importance"] - 1.0)
            + (3.0 if avg is not None and avg < 50 else 0.0)
        )
        del p["scores"]
    return profiles


def mixture_signature(state: dict[str, Any], profiles: dict[str, dict[str, Any]]) -> str:
    weak = sorted(k for k, p in profiles.items() if (p["avg_score"] or 100) < 50)
    raw = "|".join(
        [
            str(state.get("class_level")),
            ",".join(sorted(profiles)),
            ",".join(sorted(str(f) for f in state.get("focus_subjects") or [])),
            ",".join(weak),
        ]
    )
    return hashlib.sha256(raw.encode()).hexdigest()[:16]


def _candidate(
    profiles: dict[str, dict[str, Any]], days: int, rng: random.Random
) -> list[list[str]]:
    keys = list(profiles)
    week: list[list[str]] = []
    appeared_top: dict[str, int] = dict.fromkeys(keys, 0)
    prev_first: str | None = None
    for _ in range(days):
        remaining = list(keys)
        order: list[str] = []
        while remaining:

            def desirability(
                k: str, _order: list[str] = order, _prev: str | None = prev_first
            ) -> float:
                p = profiles[k]
                score = p["weight"] + rng.uniform(0, 14)
                # Subjects not yet in the week's top slots come first:
                # every selected subject must reach the week.
                score -= 9.0 * appeared_top[k]
                if _order:
                    prev_load = profiles[_order[-1]]["load"]
                    if prev_load == "hard" and p["load"] == "hard":
                        score -= 26.0  # never hard after hard
                    elif prev_load == "hard" and p["load"] == "easy":
                        score += 10.0  # hard -> easy breather
                    elif prev_load == "easy" and p["load"] == "hard":
                        score += 6.0
                    elif prev_load == "easy" and p["load"] == "easy":
                        score -= 4.0
                if not _order and k == _prev:
                    score -= 18.0  # don't open two days with same subject
                return float(score)

            nxt = max(remaining, key=desirability)
            remaining.remove(nxt)
            order.append(nxt)
        for k in order[:TOP_SLOTS]:
            appeared_top[k] += 1
        prev_first = order[0] if order else None
        week.append(order)
    return week


def _score(week: list[list[str]], profiles: dict[str, dict[str, Any]]) -> float:
    keys = list(profiles)
    top_counts = dict.fromkeys(keys, 0)
    hard_hard = 0
    daily_loads: list[int] = []
    for order in week:
        top = order[:TOP_SLOTS]
        for k in top:
            top_counts[k] += 1
        daily_loads.append(sum(_LOAD_VALUE[profiles[k]["load"]] for k in top))
        for a, b in zip(top, top[1:], strict=False):
            if profiles[a]["load"] == "hard" and profiles[b]["load"] == "hard":
                hard_hard += 1
    # Coverage: every selected subject in the week (huge), then balance
    # against each subject's fair share of top slots.
    total_top = sum(top_counts.values()) or 1
    weight_sum = sum(p["weight"] for p in profiles.values()) or 1.0
    balance_penalty = 0.0
    for k in keys:
        fair = total_top * profiles[k]["weight"] / weight_sum
        balance_penalty += abs(top_counts[k] - fair)
    missing = sum(1 for k in keys if top_counts[k] == 0)
    mean_load = sum(daily_loads) / len(daily_loads) if daily_loads else 0
    load_variance = sum(abs(x - mean_load) for x in daily_loads)
    repeat_openers = sum(
        1 for a, b in zip(week, week[1:], strict=False) if a and b and a[0] == b[0]
    )
    return (
        -1000.0 * missing
        - 60.0 * hard_hard
        - 12.0 * balance_penalty
        - 4.0 * load_variance
        - 25.0 * repeat_openers
    )


def generate_mixture(state: dict[str, Any], today: date, days: int = 7) -> dict[str, Any] | None:
    """Best of 2,000 seeded candidate mixtures for the selected subjects."""
    profiles = subject_profiles(state)
    if not profiles:
        return None
    signature = mixture_signature(state, profiles)
    # Seed by signature + ISO week: stable within the week, fresh next.
    iso = today.isocalendar()
    seed = int(hashlib.sha256(f"{signature}:{iso[0]}-{iso[1]}".encode()).hexdigest()[:12], 16)
    rng = random.Random(seed)  # noqa: S311 - seeded mixture shuffle, not security
    best_week: list[list[str]] | None = None
    best_score = float("-inf")
    for _ in range(CANDIDATES_EVALUATED):
        week = _candidate(profiles, days, rng)
        score = _score(week, profiles)
        if score > best_score:
            best_score, best_week = score, week
    if best_week is None:  # pragma: no cover - candidates always run
        return None
    return {
        "version": MIXTURE_VERSION,
        "id": hashlib.sha256(f"{signature}:{best_week}".encode()).hexdigest()[:12],
        "signature": signature,
        "generated_for": today.isoformat(),
        "candidates_evaluated": CANDIDATES_EVALUATED,
        "selected_subjects": sorted(profiles),
        "subject_load": {k: p["load"] for k, p in sorted(profiles.items())},
        "days": best_week,
        "score": round(best_score, 1),
    }


def mixture_for_state(state: dict[str, Any], today: date, days: int = 7) -> dict[str, Any] | None:
    """Saved mixture if still valid for this selection, else regenerate."""
    saved = state.get("routine_mixture")
    profiles = subject_profiles(state)
    if not profiles:
        return None
    if isinstance(saved, dict) and saved.get("days"):
        fresh = True
        try:
            age = (today - date.fromisoformat(str(saved.get("generated_for")))).days
            fresh = 0 <= age < 7
        except (TypeError, ValueError):
            fresh = False
        if (
            fresh
            and saved.get("signature") == mixture_signature(state, profiles)
            and saved.get("selected_subjects") == sorted(profiles)
            and len(saved["days"]) >= days
        ):
            return saved
    return generate_mixture(state, today, days=days)


def refresh_saved_mixture(state: dict[str, Any], today: date) -> dict[str, Any]:
    """Return state with selected subjects + best mixture saved into it.

    Called on every save path (setup / attempt / studied / profile) so
    class, selected subjects, routine mixture, revision and practice all
    read the same persisted selection."""
    topics = state.get("topics") or []
    if topics:
        state["selected_subject_slugs"] = sorted({subject_key(t) for t in topics if subject_key(t)})
        state["selected_subject_names"] = sorted(
            {str(t["subject"]) for t in topics if t.get("subject")}
        )
        mixture = mixture_for_state(state, today)
        if mixture:
            state["routine_mixture"] = mixture
    return state
