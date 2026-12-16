"""Deterministic strength/weakness insights from quiz attempt history.

Algorithm (per subject+topic group with n attempts and accuracy a):
- strength:  n >= 3 and a >= 0.75
- weakness:  n >= 3 and a < 0.60, or n >= 1 and a < 0.50 (emerging)
Snapshots are persisted to student_insights and, when object storage is
configured, exported as JSON to the configured S3-compatible bucket.
"""

from __future__ import annotations

import json
import logging
import statistics
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.common.config import settings
from core.curriculum.models import Book, Chapter
from core.progress.mastery_models import StudentInsight
from core.quiz.models import AttemptItem, BroadSubmission, Question, QuizAttempt

logger = logging.getLogger("thinkbuddy.progress.insights")

MIN_ATTEMPTS = 3
STRENGTH_ACCURACY = 0.75
WEAK_ACCURACY = 0.6
EMERGING_ACCURACY = 0.5


def _classify(attempts: int, accuracy: float) -> str:
    if attempts >= MIN_ATTEMPTS and accuracy >= STRENGTH_ACCURACY:
        return "strength"
    if attempts >= MIN_ATTEMPTS and accuracy < WEAK_ACCURACY:
        return "weakness"
    if attempts >= 1 and accuracy < EMERGING_ACCURACY:
        return "weakness"
    return "developing"


# Expected solving time per question type (ms), scaled by difficulty 0..1.
EXPECTED_BASE_MS = {"mcq": 60_000, "short": 150_000, "broad": 600_000}


def _expected_ms(question: Question) -> float:
    base = EXPECTED_BASE_MS.get(question.type or "mcq", 60_000)
    difficulty = min(1.0, max(0.0, float(question.difficulty or 0.5)))
    return base * (0.75 + 0.5 * difficulty)


def _time_label(median_ratio: float | None) -> str:
    if median_ratio is None:
        return "no_data"
    if median_ratio > 1.5:
        return "slow"
    if median_ratio < 0.6:
        return "rushed"
    return "steady"


def _cq_pct(avg_score: float | None) -> float | None:
    """Normalize an AI CQ score to a percentage using a scale heuristic.

    Stored ai_score scale is not uniform across importers: <=1 is treated as
    a fraction, <=10 as out-of-10, anything larger as already a percentage.
    """
    if avg_score is None:
        return None
    if avg_score <= 1:
        pct = avg_score * 100
    elif avg_score <= 10:
        pct = avg_score * 10
    else:
        pct = avg_score
    return round(min(100.0, pct), 1)


async def compute_strengths_weaknesses(db: AsyncSession, student_id: uuid.UUID) -> dict[str, Any]:
    """Compute per-topic and per-subject strengths/weaknesses from quiz history."""
    stmt = (
        select(AttemptItem, Question, Chapter, Book, QuizAttempt, BroadSubmission)
        .join(QuizAttempt, QuizAttempt.id == AttemptItem.attempt_id)
        .join(Question, Question.id == AttemptItem.question_id)
        .outerjoin(Chapter, Chapter.id == Question.chapter_id)
        .outerjoin(Book, Book.id == Chapter.book_id)
        .outerjoin(BroadSubmission, BroadSubmission.attempt_item_id == AttemptItem.id)
        .where(QuizAttempt.student_id == student_id)
        .order_by(QuizAttempt.created_at.asc())
    )
    rows = (await db.execute(stmt)).all()

    topics: dict[tuple[str, str, str], dict[str, Any]] = {}
    subjects: dict[str, dict[str, Any]] = {}
    total_attempts = 0
    total_correct = 0
    total_cq = 0
    exam_attempt_stats: dict[str, dict[str, Any]] = {}

    for attempt_item, question, chapter, book, quiz_attempt, broad in rows:
        has_grade = attempt_item.is_correct is not None
        has_cq = broad is not None
        if not has_grade and not has_cq:
            continue
        subject = (book.subject if book else None) or "unknown"
        chapter_id = str(question.chapter_id) if question.chapter_id else ""
        topic_name = question.concept_id or (chapter.title if chapter else None) or "General"
        key = (subject, chapter_id, topic_name)
        entry = topics.setdefault(
            key,
            {
                "subject": subject,
                "chapter_id": chapter_id or None,
                "topic": topic_name,
                "attempts": 0,
                "correct": 0,
                "cq_count": 0,
                "cq_score_sum": 0.0,
                "cq_scored": 0,
                "time_ratios": [],
            },
        )
        subj = subjects.setdefault(
            subject,
            {
                "subject": subject,
                "attempts": 0,
                "correct": 0,
                "cq_count": 0,
                "cq_score_sum": 0.0,
                "cq_scored": 0,
                "time_ratios": [],
                "exam_items": 0,
                "exam_correct": 0,
            },
        )
        if has_grade:
            entry["attempts"] += 1
            subj["attempts"] += 1
            total_attempts += 1
            if attempt_item.is_correct:
                entry["correct"] += 1
                subj["correct"] += 1
                total_correct += 1
        if has_cq:
            entry["cq_count"] += 1
            subj["cq_count"] += 1
            total_cq += 1
            if broad.ai_score is not None:
                entry["cq_score_sum"] += float(broad.ai_score)
                entry["cq_scored"] += 1
                subj["cq_score_sum"] += float(broad.ai_score)
                subj["cq_scored"] += 1
        if attempt_item.time_spent_ms and attempt_item.time_spent_ms > 0:
            ratio = attempt_item.time_spent_ms / _expected_ms(question)
            entry["time_ratios"].append(ratio)
            subj["time_ratios"].append(ratio)
        if quiz_attempt.mode == "assessed":
            stats = exam_attempt_stats.setdefault(
                str(quiz_attempt.id),
                {"created_at": quiz_attempt.created_at, "correct": 0, "total": 0},
            )
            if has_grade:
                subj["exam_items"] += 1
                stats["total"] += 1
                if attempt_item.is_correct:
                    subj["exam_correct"] += 1
                    stats["correct"] += 1

    def _finalize_time_fields(entry: dict[str, Any]) -> None:
        ratios = entry.pop("time_ratios", [])
        median_ratio = round(statistics.median(ratios), 2) if ratios else None
        entry["median_time_ratio"] = median_ratio
        entry["time_label"] = _time_label(median_ratio)
        if entry.get("cq_scored"):
            entry["cq_avg_score"] = round(entry["cq_score_sum"] / entry["cq_scored"], 2)
        else:
            entry["cq_avg_score"] = None
        entry["cq_accuracy_pct"] = _cq_pct(entry["cq_avg_score"])

    strengths: list[dict[str, Any]] = []
    weaknesses: list[dict[str, Any]] = []
    for entry in topics.values():
        accuracy = entry["correct"] / entry["attempts"] if entry["attempts"] else 0.0
        entry["accuracy_pct"] = round(accuracy * 100, 1)
        label = _classify(entry["attempts"], accuracy)
        entry["label"] = label
        _finalize_time_fields(entry)
        if label == "strength":
            strengths.append(entry)
        elif label == "weakness":
            weaknesses.append(entry)

    strengths.sort(key=lambda e: (-e["accuracy_pct"], -e["attempts"]))
    weaknesses.sort(key=lambda e: (e["accuracy_pct"], -e["attempts"]))

    subject_rows: list[dict[str, Any]] = []
    for subj in subjects.values():
        accuracy = subj["correct"] / subj["attempts"] if subj["attempts"] else 0.0
        row = {**subj, "accuracy_pct": round(accuracy * 100, 1)}
        row["label"] = _classify(row["attempts"], accuracy)
        row["exam_accuracy_pct"] = (
            round((row["exam_correct"] / row["exam_items"]) * 100, 1) if row["exam_items"] else None
        )
        _finalize_time_fields(row)
        subject_rows.append(row)
    subject_rows.sort(key=lambda e: e["accuracy_pct"])

    # Exam trend: split assessed attempts (chronological) into halves and
    # compare item accuracy between the earlier and later halves.
    exam_summary: dict[str, Any] = {
        "assessed_attempts": len(exam_attempt_stats),
        "exam_accuracy_pct": None,
        "trend": "insufficient_data",
        "trend_delta_pp": None,
    }
    ordered_exams = sorted(
        exam_attempt_stats.values(),
        key=lambda s: s["created_at"] or datetime.min.replace(tzinfo=UTC),
    )
    graded_exams = [s for s in ordered_exams if s["total"] > 0]
    if graded_exams:
        exam_summary["exam_accuracy_pct"] = round(
            sum(s["correct"] for s in graded_exams) / sum(s["total"] for s in graded_exams) * 100,
            1,
        )
    if len(graded_exams) >= 2:
        half = max(1, len(graded_exams) // 2)
        first, second = graded_exams[:half], graded_exams[half:]
        first_acc = sum(s["correct"] for s in first) / max(1, sum(s["total"] for s in first))
        second_acc = sum(s["correct"] for s in second) / max(1, sum(s["total"] for s in second))
        delta = round((second_acc - first_acc) * 100, 1)
        exam_summary["trend_delta_pp"] = delta
        exam_summary["trend"] = (
            "improving" if delta > 5 else "declining" if delta < -5 else "stable"
        )
        exam_summary["exam_accuracy_pct"] = round(
            sum(s["correct"] for s in graded_exams) / sum(s["total"] for s in graded_exams) * 100,
            1,
        )

    return {
        "student_id": str(student_id),
        "strengths": strengths,
        "weaknesses": weaknesses,
        "subjects": subject_rows,
        "exam_summary": exam_summary,
        "totals": {
            "attempts": total_attempts,
            "correct": total_correct,
            "accuracy_pct": round((total_correct / total_attempts) * 100, 1)
            if total_attempts
            else 0.0,
            "cq_attempts": total_cq,
        },
    }


def _try_store_export(
    student_id: uuid.UUID, insight_id: uuid.UUID, result: dict[str, Any]
) -> str | None:
    """Best-effort export of the insight JSON to S3-compatible object storage."""
    try:
        import boto3

        bucket = settings.S3_BUCKET_NAME
        if not bucket:
            return None
        key = f"students/{student_id}/insights/{insight_id}.json"
        client = boto3.client(
            "s3",
            endpoint_url=settings.S3_ENDPOINT_URL,
            aws_access_key_id=settings.S3_ACCESS_KEY_ID,
            aws_secret_access_key=settings.S3_SECRET_ACCESS_KEY,
            region_name=settings.S3_REGION,
        )
        client.put_object(
            Bucket=bucket,
            Key=key,
            Body=json.dumps(result, ensure_ascii=False, default=str).encode("utf-8"),
            ContentType="application/json",
        )
        return key
    except Exception as exc:  # storage optional: DB snapshot is the source of truth
        logger.warning("Insight export to object storage skipped: %s", exc)
        return None


async def recompute_and_store_insights(db: AsyncSession, student_id: uuid.UUID) -> dict[str, Any]:
    """Compute insights, persist a snapshot, and return the stored result."""
    result = await compute_strengths_weaknesses(db, student_id)
    insight = StudentInsight(
        student_id=student_id,
        strengths=result["strengths"],
        weaknesses=result["weaknesses"],
        summary={"subjects": result["subjects"], "totals": result["totals"]},
        payload=result,
    )
    db.add(insight)
    await db.flush()
    insight.export_key = _try_store_export(student_id, insight.id, result)
    await db.flush()
    return {
        **result,
        "insight_id": str(insight.id),
        "export_key": insight.export_key,
        "computed_at": insight.computed_at.isoformat() if insight.computed_at else None,
    }


async def latest_insight_snapshot(db: AsyncSession, student_id: uuid.UUID) -> dict[str, Any] | None:
    """Return the most recent stored snapshot, if one exists."""
    stmt = (
        select(StudentInsight)
        .where(StudentInsight.student_id == student_id)
        .order_by(StudentInsight.computed_at.desc())
        .limit(1)
    )
    insight = (await db.execute(stmt)).scalar_one_or_none()
    if insight is None:
        return None
    payload = dict(insight.payload or {})
    payload["insight_id"] = str(insight.id)
    payload["export_key"] = insight.export_key
    payload["computed_at"] = insight.computed_at.isoformat() if insight.computed_at else None
    return payload
