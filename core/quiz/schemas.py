"""Pydantic schemas for Secure Quiz Engine (P04).

Enforces Rule 6: Answer keys and explanations NEVER appear in active student schemas.
"""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, Field, model_serializer

# ---------------------------------------------------------------------------
# Public Question Schemas (Zero Leakage)
# ---------------------------------------------------------------------------


class QuestionOptionPublic(BaseModel):
    """Option with opaque ID and localized text/blocks."""

    id: str = Field(description="Opaque option identifier")
    text: str = Field(description="Localized option text (Bangla/English)")


class QuestionPublic(BaseModel):
    """Question representation served to students during active quizzes.

    Zero answer keys, rubrics, or explanations are present.
    """

    id: uuid.UUID
    type: Literal["mcq", "short", "broad"]
    chapter_id: uuid.UUID | None = None
    concept_id: str | None = None
    difficulty: float
    language: str
    pool: str = "both"
    stem: dict[str, Any]
    options: list[QuestionOptionPublic] = Field(default_factory=list)


class AttemptItemPublic(BaseModel):
    """Sequential quiz item served to the student."""

    position: int
    nonce: str
    time_limit_s: int | None = None
    question: QuestionPublic


# ---------------------------------------------------------------------------
# Attempt Lifecycle Schemas
# ---------------------------------------------------------------------------


class CreateAttemptRequest(BaseModel):
    device_id: str | None = None


class CreateAttemptResponse(BaseModel):
    attempt_id: uuid.UUID
    state: str
    nonce: str
    deadline_at: datetime | None = None
    attempt_token: str


class StartAttemptRequest(BaseModel):
    attempt_id: uuid.UUID | None = None
    device_id: str | None = None
    language: str | None = None
    topic_id: str | None = None
    concept_ids: list[str] | None = None
    chapter_ids: list[uuid.UUID] | None = None
    subject: str | None = None
    level: str | None = None
    board: bool | None = None
    class_level: int | None = None
    chapter: str | None = None
    integrity_verdict: str | None = None
    integrity_token: str | None = None


class StartAttemptResponse(BaseModel):
    attempt_id: uuid.UUID
    quiz_id: uuid.UUID
    state: str
    mode: str
    started_at: datetime
    deadline_at: datetime
    attempt_token: str
    total_items: int
    # Honest practice matching scope: chapter+class / subject+class /
    # subject / generic / none (never a silently wrong subject).
    matched_scope: str | None = None
    scope_counts: dict[str, int] = {}
    current_item: AttemptItemPublic | None = None


class AnswerItemRequest(BaseModel):
    nonce: str
    response: dict[str, Any]  # {"selected_option_id": "opt_..."} or {"text": "..."}
    time_spent_ms: int = Field(default=0, ge=0)


class AnswerItemResponse(BaseModel):
    position: int
    answered: bool
    is_correct: bool | None = None  # None in assessed mode until finalized!
    next_item: AttemptItemPublic | None = None
    has_more: bool = False
    # Practice only, and only AFTER this item was answered: the correct
    # option + explanation so a wrong answer teaches immediately instead
    # of at the end-of-quiz review. Always None in assessed mode.
    correct_option_id: str | None = None
    correct_answer_text: str | None = None
    explanation: str | None = None

    @model_serializer(mode="wrap")
    def _omit_empty_feedback(self, handler):  # type: ignore[no-untyped-def]
        # Assessed mode: feedback keys must be ABSENT, not null
        # (zero-leakage contract). is_correct/next_item stay as null.
        data = handler(self)
        for key in ("correct_option_id", "correct_answer_text", "explanation"):
            if data.get(key) is None:
                data.pop(key, None)
        return data


class SubmitAttemptResponse(BaseModel):
    attempt_id: uuid.UUID
    state: str
    score: float
    total_possible_score: float
    integrity_score: float
    is_flagged: bool = False
    invalid_reason: str | None = None
    submitted_at: datetime


class AttemptEventRequest(BaseModel):
    type: str  # app_background, focus_lost, screenshot_attempt, multi_window, overlay, clipboard, chat_attempt
    meta: dict[str, Any] = Field(default_factory=dict)


class AttemptEventResponse(BaseModel):
    recorded: bool = True
    integrity_score: float
    state: str  # active, paused, or invalidated


# ---------------------------------------------------------------------------
# Attempt Review Schemas (Strictly After Submission Only)
# ---------------------------------------------------------------------------


class AttemptItemReview(BaseModel):
    position: int
    question: QuestionPublic
    student_response: dict[str, Any] | None
    is_correct: bool | None
    points: float
    correct_answer: dict[str, Any]
    explanation: dict[str, Any]


class AttemptReviewResponse(BaseModel):
    attempt_id: uuid.UUID
    quiz_id: uuid.UUID
    quiz_title: str
    mode: str
    state: str
    score: float
    total_possible_score: float
    integrity_score: float
    unverified_device: bool = False
    started_at: datetime | None
    submitted_at: datetime | None
    items: list[AttemptItemReview]


class AllowAttemptRequest(BaseModel):
    reason: str = Field(
        min_length=3, max_length=500, description="Parent or admin reason for allowing the attempt"
    )


# ---------------------------------------------------------------------------
# Admin Question Bank Import Schemas
# ---------------------------------------------------------------------------


class QuestionAdminCreate(BaseModel):
    type: Literal["mcq", "short", "broad"]
    chapter_id: uuid.UUID | None = None
    concept_id: str | None = None
    difficulty: float = Field(default=0.5, ge=0.0, le=1.0)
    language: str = "bn"
    stem: dict[str, Any]
    options: list[QuestionOptionPublic] = Field(default_factory=list)
    correct_option_id: str | None = None
    correct_text: str | None = None
    accepted_answers: list[str] = Field(default_factory=list)
    grading_rules: dict[str, Any] = Field(default_factory=dict)
    explanation: dict[str, Any] = Field(default_factory=dict)
    rubric: dict[str, Any] = Field(default_factory=dict)
    source_chunk_ids: list[str] = Field(default_factory=list)
    origin: str = "curated"
    review_status: str = "approved"
    pool: str = "both"
    variant_group_id: uuid.UUID | None = None
