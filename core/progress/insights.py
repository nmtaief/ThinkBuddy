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
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.common.config import settings
from core.curriculum.models import Book, Chapter
from core.progress.mastery_models import StudentInsight
from core.quiz.models import AttemptItem, Question, QuizAttempt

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


async def compute_strengths_weaknesses(db: AsyncSession, student_id: uuid.UUID) -> dict[str, Any]:
    """Compute per-topic and per-subject strengths/weaknesses from quiz history."""
    stmt = (
        select(AttemptItem, Question, Chapter, Book)
        .join(QuizAttempt, QuizAttempt.id == AttemptItem.attempt_id)
        .join(Question, Question.id == AttemptItem.question_id)
        .outerjoin(Chapter, Chapter.id == Question.chapter_id)
        .outerjoin(Book, Book.id == Chapter.book_id)
        .where(
            QuizAttempt.student_id == student_id,
            AttemptItem.is_correct.is_not(None),
        )
    )
    rows = (await db.execute(stmt)).all()

    topics: dict[tuple[str, str, str], dict[str, Any]] = {}
    subjects: dict[str, dict[str, Any]] = {}
    total_attempts = 0
    total_correct = 0

    for attempt_item, question, chapter, book in rows:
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
            },
        )
        subj = subjects.setdefault(subject, {"subject": subject, "attempts": 0, "correct": 0})
        entry["attempts"] += 1
        subj["attempts"] += 1
        total_attempts += 1
        if attempt_item.is_correct:
            entry["correct"] += 1
            subj["correct"] += 1
            total_correct += 1

    strengths: list[dict[str, Any]] = []
    weaknesses: list[dict[str, Any]] = []
    for entry in topics.values():
        accuracy = entry["correct"] / entry["attempts"] if entry["attempts"] else 0.0
        entry["accuracy_pct"] = round(accuracy * 100, 1)
        label = _classify(entry["attempts"], accuracy)
        entry["label"] = label
        if label == "strength":
            strengths.append(entry)
        elif label == "weakness":
            weaknesses.append(entry)

    strengths.sort(key=lambda e: (-e["accuracy_pct"], -e["attempts"]))
    weaknesses.sort(key=lambda e: (e["accuracy_pct"], -e["attempts"]))

    subject_rows: list[dict[str, Any]] = []
    for subj in subjects.values():
        accuracy = subj["correct"] / subj["attempts"] if subj["attempts"] else 0.0
        subject_rows.append(
            {
                **subj,
                "accuracy_pct": round(accuracy * 100, 1),
                "label": _classify(subj["attempts"], accuracy),
            }
        )
    subject_rows.sort(key=lambda e: e["accuracy_pct"])

    return {
        "student_id": str(student_id),
        "strengths": strengths,
        "weaknesses": weaknesses,
        "subjects": subject_rows,
        "totals": {
            "attempts": total_attempts,
            "correct": total_correct,
            "accuracy_pct": round((total_correct / total_attempts) * 100, 1)
            if total_attempts
            else 0.0,
        },
    }


def _try_store_export(
    student_id: uuid.UUID, insight_id: uuid.UUID, result: dict[str, Any]
) -> str | None:
    """Best-effort export of the insight JSON to S3-compatible object storage."""
    try:
        import boto3  # type: ignore[import-untyped]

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
