"""Weekly routine review: performance insights -> routine adjustments.

Pipeline per student:
1. Recompute strength/weakness insights (quiz MCQ, CQ broad answers,
   time-vs-expected, assessed-exam trend) and persist a snapshot.
2. Compare planned vs actual study time over the last 7 days (tasks) and
   adjust daily study minutes (bounded ±15%, clamped 30-480).
3. Re-weight syllabus chapters: weakness chapters up (x1.5, max 3.0),
   strength chapters down (x0.7, min 0.3).
4. Ask the active LLM (DeepSeek/OpenRouter per admin config) for a
   Bangla/English summary + focus subjects; deterministic fallback.
5. Regenerate future plan days through the planner (reason=weekly_review).
"""

from __future__ import annotations

import json
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.audit.models import AuditLog
from core.chat.llm import get_active_llm_gateway
from core.common.database import AsyncSessionLocal
from core.families.models import StudentProfile
from core.planner.models import PlanDay, StudySetup, SyllabusItem, Task
from core.progress.insights import recompute_and_store_insights
from core.progress.mastery_models import StudentInsight

logger = logging.getLogger("thinkbuddy.progress.weekly_review")

_inflight: set[uuid.UUID] = set()


def weekly_review_inflight(student_id: uuid.UUID) -> bool:
    return student_id in _inflight


def _deterministic_ai_fallback(insights: dict[str, Any]) -> dict[str, Any]:
    weak_subjects = [w["subject"] for w in insights.get("weaknesses", [])][:3]
    focus = list(dict.fromkeys(weak_subjects))
    actions = [f"Increase focused practice for {s} this week." for s in focus]
    summary_en = (
        "Weekly focus based on quiz/CQ performance: "
        + (", ".join(focus) or "keep steady practice")
        + "."
    )
    return {
        "summary_en": summary_en,
        "summary_bn": "",
        "focus_subjects": focus,
        "actions": actions,
        "fallback": True,
    }


async def _ai_summary(db: AsyncSession, insights: dict[str, Any]) -> dict[str, Any]:
    """Best-effort LLM summary of the metrics; deterministic fallback."""
    compact = {
        "subjects": [
            {
                "subject": s.get("subject"),
                "accuracy_pct": s.get("accuracy_pct"),
                "cq_accuracy_pct": s.get("cq_accuracy_pct"),
                "exam_accuracy_pct": s.get("exam_accuracy_pct"),
                "median_time_ratio": s.get("median_time_ratio"),
                "time_label": s.get("time_label"),
                "label": s.get("label"),
            }
            for s in insights.get("subjects", [])
        ],
        "weaknesses": insights.get("weaknesses", [])[:5],
        "strengths": insights.get("strengths", [])[:5],
        "exam_summary": insights.get("exam_summary", {}),
        "totals": insights.get("totals", {}),
    }
    try:
        gateway = await get_active_llm_gateway(db)
        if gateway is None:
            return _deterministic_ai_fallback(insights)
        prompt = (
            "You are Buddy, a study-planning tutor for a Bangladeshi student. "
            "Based on these performance metrics (JSON), return ONLY a JSON object with keys: "
            '"summary_bn" (Bangla, 2-3 sentences), "summary_en" (English, 2-3 sentences), '
            '"focus_subjects" (list of subject names to focus this week), '
            '"actions" (list of concrete study actions). Metrics:\n'
            + json.dumps(compact, ensure_ascii=False, default=str)
        )
        result = await gateway.generate_chat(
            [
                {"role": "system", "content": "Return only valid JSON."},
                {"role": "user", "content": prompt},
            ],
            timeout=60.0,
        )
        content = (result.content or "").strip()
        start, end = content.find("{"), content.rfind("}")
        parsed = json.loads(content[start : end + 1]) if start >= 0 and end > start else {}
        if not isinstance(parsed, dict) or "summary_en" not in parsed:
            return _deterministic_ai_fallback(insights)
        return {
            "summary_bn": str(parsed.get("summary_bn", "")),
            "summary_en": str(parsed.get("summary_en", "")),
            "focus_subjects": [str(x) for x in parsed.get("focus_subjects", [])][:5],
            "actions": [str(x) for x in parsed.get("actions", [])][:8],
            "fallback": False,
            "model": result.model,
        }
    except Exception as exc:  # noqa: BLE001 - AI summary is best-effort
        logger.warning("Weekly review AI summary failed, using fallback: %s", exc)
        return _deterministic_ai_fallback(insights)


async def run_weekly_review(db: AsyncSession, student_id: uuid.UUID) -> dict[str, Any]:
    """Run one student's weekly review and apply routine adjustments."""
    if student_id in _inflight:
        return {"student_id": str(student_id), "skipped": True, "reason": "review_in_progress"}
    _inflight.add(student_id)
    try:
        insights = await recompute_and_store_insights(db, student_id)

        # Planned vs actual over the last 7 days (scheduled plan days).
        since = datetime.now(UTC).date() - timedelta(days=7)
        task_stmt = (
            select(Task)
            .join(PlanDay, PlanDay.id == Task.plan_day_id)
            .where(Task.student_id == student_id, PlanDay.date >= since)
        )
        tasks = list((await db.execute(task_stmt)).scalars().all())
        planned_minutes = sum(t.est_minutes for t in tasks)
        completed_minutes = sum(t.est_minutes for t in tasks if t.status == "done")
        completion_rate = (
            round(completed_minutes / planned_minutes, 3) if planned_minutes >= 30 else None
        )

        # Daily minutes adjustment (bounded).
        profile = (
            await db.execute(select(StudentProfile).where(StudentProfile.user_id == student_id))
        ).scalar_one_or_none()
        daily_before = profile.daily_minutes if profile else 60
        daily_after = daily_before
        if profile is not None and completion_rate is not None:
            if completion_rate < 0.5:
                daily_after = round(daily_before * 0.85 / 5) * 5
            elif completion_rate > 0.9:
                daily_after = round(daily_before * 1.1 / 5) * 5
            daily_after = max(30, min(480, daily_after))
            if daily_after != daily_before:
                profile.daily_minutes = daily_after

        # Syllabus weight adjustments by chapter strength/weakness.
        weak_chapters = {
            uuid.UUID(t["chapter_id"])
            for t in insights.get("weaknesses", [])
            if t.get("chapter_id")
        }
        strong_chapters = {
            uuid.UUID(t["chapter_id"]) for t in insights.get("strengths", []) if t.get("chapter_id")
        }
        weight_changes: list[dict[str, Any]] = []
        wanted = weak_chapters | strong_chapters
        if wanted:
            item_stmt = (
                select(SyllabusItem)
                .join(StudySetup, StudySetup.id == SyllabusItem.setup_id)
                .where(
                    StudySetup.student_id == student_id,
                    SyllabusItem.chapter_id.in_(wanted),
                )
            )
            for item in (await db.execute(item_stmt)).scalars().all():
                old = float(item.weight)
                if item.chapter_id in weak_chapters:
                    new = min(3.0, round(old * 1.5, 2))
                else:
                    new = max(0.3, round(old * 0.7, 2))
                if new != old:
                    item.weight = new
                    weight_changes.append(
                        {"chapter_id": str(item.chapter_id), "from": old, "to": new}
                    )
        await db.flush()

        ai_summary = await _ai_summary(db, insights)

        applied = False
        plan_version: int | None = None
        regen_error: str | None = None
        try:
            from core.planner.router import execute_student_plan_regeneration

            _out, plan_version = await execute_student_plan_regeneration(
                db=db, student_id=student_id, reason="weekly_review", future_only=True
            )
            applied = True
        except Exception as exc:  # noqa: BLE001 - review persists even if regen fails
            logger.warning("Weekly review regeneration failed for %s: %s", student_id, exc)
            regen_error = str(exc)[:200]

        review_block = {
            "reviewed_at": datetime.now(UTC).isoformat(),
            "completion_rate": completion_rate,
            "planned_minutes_7d": planned_minutes,
            "completed_minutes_7d": completed_minutes,
            "daily_minutes_before": daily_before,
            "daily_minutes_after": daily_after,
            "weight_changes": weight_changes,
            "applied": applied,
            "plan_version": plan_version,
            "regen_error": regen_error,
        }

        snap = (
            await db.execute(
                select(StudentInsight)
                .where(StudentInsight.student_id == student_id)
                .order_by(StudentInsight.computed_at.desc())
                .limit(1)
            )
        ).scalar_one_or_none()
        if snap is not None:
            payload = dict(snap.payload or {})
            payload["weekly_review"] = review_block
            payload["ai_summary"] = ai_summary
            snap.payload = payload
            summary = dict(snap.summary or {})
            summary["weekly_review"] = review_block
            snap.summary = summary

        db.add(
            AuditLog(
                actor_id=student_id,
                action="planner.weekly_review",
                target_type="student_plan",
                target_id=str(student_id),
                meta={
                    "completion_rate": completion_rate,
                    "daily_minutes_before": daily_before,
                    "daily_minutes_after": daily_after,
                    "weight_changes": len(weight_changes),
                    "applied": applied,
                    "ai_fallback": ai_summary.get("fallback", True),
                },
            )
        )
        await db.commit()

        return {
            "student_id": str(student_id),
            "applied": applied,
            "plan_version": plan_version,
            "regen_error": regen_error,
            "completion_rate": completion_rate,
            "planned_minutes_7d": planned_minutes,
            "completed_minutes_7d": completed_minutes,
            "daily_minutes_before": daily_before,
            "daily_minutes_after": daily_after,
            "weight_changes": weight_changes,
            "exam_summary": insights.get("exam_summary", {}),
            "focus_subjects": ai_summary.get("focus_subjects", []),
            "ai_summary": ai_summary,
        }
    finally:
        _inflight.discard(student_id)


async def run_weekly_review_background(student_id: uuid.UUID) -> None:
    """Background wrapper with its own session (for lazy weekly triggers)."""
    try:
        async with AsyncSessionLocal() as db:
            await run_weekly_review(db, student_id)
    except Exception:  # noqa: BLE001 - background job must never crash the loop
        logger.exception("Background weekly review failed for %s", student_id)
