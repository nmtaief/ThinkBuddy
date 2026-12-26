"""API Endpoints for Secure Quiz Engine (P04).

Conforms strictly to:
- docs/04_API_CONTRACT.md §2 (Quiz)
- docs/05_SECURE_QUIZ.md §2, §4, §5
"""

from __future__ import annotations

import logging
import uuid
from typing import Annotated, Any

from fastapi import APIRouter, Depends, Header, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from core.auth.dependencies import get_current_user, require_role
from core.auth.models import User
from core.common.database import get_db_session
from core.common.policy import can_access_student
from core.common.service_token import require_internal_service_token
from core.quiz.models import OPEN_ATTEMPT_STATES, QuizAttempt
from core.quiz.schemas import (
    AllowAttemptRequest,
    AnswerItemRequest,
    AnswerItemResponse,
    AttemptEventRequest,
    AttemptEventResponse,
    AttemptReviewResponse,
    StartAttemptRequest,
    StartAttemptResponse,
    SubmitAttemptResponse,
)
from core.quiz.service import QuizService

logger = logging.getLogger(__name__)

router = APIRouter(tags=["Quiz"])


def _extract_token(authorization: str | None, x_attempt_token: str | None) -> str:
    """Extract attempt token from X-Attempt-Token header or Authorization header."""
    if x_attempt_token:
        return x_attempt_token
    if authorization:
        parts = authorization.split()
        if len(parts) == 2 and parts[0].lower() == "bearer":
            return parts[1]
    return ""


# ---------------------------------------------------------------------------
# Helper: Create Quiz for Student
# ---------------------------------------------------------------------------


@router.post(
    "/students/{student_id}/quizzes",
    response_model=dict[str, Any],
    status_code=status.HTTP_201_CREATED,
)
async def create_student_quiz(
    student_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    payload: dict[str, Any],
) -> dict[str, Any]:
    """Create a quiz session for a student."""
    # Ownership: self or linked parent or admin
    if not await can_access_student(current_user, student_id, db):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={"code": "FORBIDDEN", "message": "Cannot create quiz for another student."},
        )

    service = QuizService(db)
    chapter_ids: list[uuid.UUID] = []
    for c in payload.get("chapter_ids") or []:
        try:
            chapter_ids.append(uuid.UUID(str(c)))
        except (ValueError, AttributeError) as _exc:
            logging.getLogger(__name__).debug("suppressed: %s", _exc)
    chapter_ids_or_none: list[uuid.UUID] | None = chapter_ids or None
    quiz = await service.builder.build_quiz(
        student_id=student_id,
        chapter_ids=chapter_ids_or_none,
        concept_ids=payload.get("concept_ids"),
        title=payload.get("title", "Daily Quiz"),
        kind=payload.get("kind", "daily"),
        mode=payload.get("mode", "assessed"),
        question_count=payload.get("question_count")
        or (20 if payload.get("mode", "assessed") == "practice" else 5),
        time_limit_s=payload.get("time_limit_s", 600),
    )
    await db.commit()

    return {
        "id": str(quiz.id),
        "student_id": str(quiz.student_id),
        "title": quiz.title,
        "kind": quiz.kind,
        "mode": quiz.mode,
        "time_limit_s": quiz.time_limit_s,
        "question_count": quiz.question_count,
    }


# ---------------------------------------------------------------------------
# Attempt Endpoints (docs/04_API_CONTRACT.md §2)
# ---------------------------------------------------------------------------


@router.post(
    "/quizzes/{quiz_id}/attempts/create",
    response_model=dict[str, Any],
    status_code=status.HTTP_201_CREATED,
)
async def create_quiz_attempt_endpoint(
    quiz_id: uuid.UUID,
    payload: StartAttemptRequest,
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    x_client_platform: str = Header("android", alias="X-Client-Platform"),
    x_device_id: str | None = Header(None, alias="X-Device-Id"),
) -> dict[str, Any]:
    """Create a quiz attempt in state 'created' with a short 5-minute expiry.

    Returns attempt_id and integrity_nonce (bound to attempt_id) for Play Integrity.
    """
    service = QuizService(db)
    attempt = await service.create_attempt(
        quiz_id=quiz_id,
        student_id=current_user.id,
        client_platform=x_client_platform,
        device_id=payload.device_id or x_device_id,
    )
    raw_nonce = getattr(attempt, "_raw_nonce", str(attempt.id))
    return {
        "attempt_id": str(attempt.id),
        "state": attempt.state,
        "nonce": raw_nonce,
        "deadline_at": attempt.deadline_at.isoformat() if attempt.deadline_at else None,
        "attempt_token": attempt.attempt_token,
    }


@router.post(
    "/quizzes/{quiz_id}/attempts",
    response_model=StartAttemptResponse,
    status_code=status.HTTP_201_CREATED,
)
async def start_quiz_attempt(
    quiz_id: uuid.UUID,
    payload: StartAttemptRequest,
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    request: Request,
    x_client_platform: str = Header("android", alias="X-Client-Platform"),
    x_device_id: str | None = Header(None, alias="X-Device-Id"),
    x_device_integrity: str | None = Header(None, alias="X-Device-Integrity"),
) -> StartAttemptResponse:
    """Start a quiz attempt.

    Enforces:
    - Web platform practice-only restriction
    - Device integrity verdict (Play Integrity / App Attest)
    - One-active-assessed-attempt limit per student
    - Sequential question serving (Rule 6: answer keys withheld)
    """
    if not current_user.has_parental_consent:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "CONSENT_WITHDRAWN",
                "message": "Parental consent is required to process minor student data. Processing is suspended.",
            },
        )
    service = QuizService(db)
    return await service.start_attempt(
        quiz_id=quiz_id,
        student_id=current_user.id,
        client_platform=x_client_platform,
        device_id=payload.device_id or x_device_id,
        integrity_verdict=payload.integrity_token
        or payload.integrity_verdict
        or x_device_integrity,
        headers=dict(request.headers),
        attempt_id=payload.attempt_id,
        language=payload.language,
        concept_ids=payload.concept_ids or ([payload.topic_id] if payload.topic_id else None),
        chapter_ids=payload.chapter_ids,
        subject=payload.subject,
        level=payload.level,
        board=payload.board,
        class_level=payload.class_level,
        chapter=payload.chapter,
    )


@router.post(
    "/attempts/{attempt_id}/attest",
    response_model=StartAttemptResponse,
    status_code=status.HTTP_200_OK,
)
async def attest_quiz_attempt(
    attempt_id: uuid.UUID,
    payload: StartAttemptRequest,
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    request: Request,
    x_client_platform: str = Header("android", alias="X-Client-Platform"),
    x_device_id: str | None = Header(None, alias="X-Device-Id"),
    x_device_integrity: str | None = Header(None, alias="X-Device-Integrity"),
) -> StartAttemptResponse:
    """Attest and activate a created quiz attempt using Play Integrity token.

    Moves attempt state from 'created' to 'active'.
    Validates single-use random server nonce and enforces device downgrade prevention.
    """
    service = QuizService(db)
    attempt_res = await db.execute(select(QuizAttempt).where(QuizAttempt.id == attempt_id))
    attempt = attempt_res.scalar_one_or_none()
    if not attempt or attempt.student_id != current_user.id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "ATTEMPT_NOT_FOUND", "message": "Attempt not found."},
        )
    if not current_user.has_parental_consent:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail={
                "code": "CONSENT_WITHDRAWN",
                "message": "Parental consent is required to process minor student data. Processing is suspended.",
            },
        )
    return await service.start_attempt(
        quiz_id=attempt.quiz_id,
        student_id=current_user.id,
        client_platform=x_client_platform,
        device_id=payload.device_id or x_device_id,
        integrity_verdict=payload.integrity_token
        or payload.integrity_verdict
        or x_device_integrity,
        headers=dict(request.headers),
        attempt_id=attempt_id,
    )


@router.post(
    "/attempts/{attempt_id}/items/{position}/answer",
    response_model=AnswerItemResponse,
    status_code=status.HTTP_200_OK,
)
async def answer_quiz_item(
    attempt_id: uuid.UUID,
    position: int,
    payload: AnswerItemRequest,
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    authorization: str | None = Header(None),
    x_attempt_token: str | None = Header(None, alias="X-Attempt-Token"),
) -> AnswerItemResponse:
    """Submit one item answer in sequence.

    Enforces:
    - Server deadline authority (expired attempts rejected and auto-submitted)
    - Per-item server nonce verification preventing replay
    - Withholds correctness feedback in assessed mode until submit
    """
    token = _extract_token(authorization, x_attempt_token)
    service = QuizService(db)
    try:
        return await service.answer_item(
            attempt_id=attempt_id,
            position=position,
            student_id=current_user.id,
            nonce=payload.nonce,
            response=payload.response,
            time_spent_ms=payload.time_spent_ms,
            token=token,
        )
    except HTTPException:
        raise
    except TimeoutError as exc:
        logger.warning(
            "Database timeout during quiz item answer (%s); returning retryable 503", exc
        )
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            headers={"Retry-After": "1"},
            detail={
                "code": "DB_CONGESTION_RETRYABLE",
                "message": "Database connection pool is temporarily congested. Please retry submission.",
                "retryable": True,
            },
        ) from exc
    except Exception as exc:
        err_str = str(exc).lower()
        if any(term in err_str for term in ("timeout", "deadlock", "connection", "lock", "pool")):
            logger.warning(
                "Transient database contention during quiz answer (%s); returning retryable 503",
                exc,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                headers={"Retry-After": "1"},
                detail={
                    "code": "DB_CONTENTION_RETRYABLE",
                    "message": "Database is temporarily congested under concurrency. Please retry submission.",
                    "retryable": True,
                },
            ) from exc
        raise


@router.post(
    "/attempts/{attempt_id}/events",
    response_model=AttemptEventResponse,
    status_code=status.HTTP_200_OK,
)
async def record_attempt_event(
    attempt_id: uuid.UUID,
    payload: AttemptEventRequest,
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    authorization: str | None = Header(None),
    x_attempt_token: str | None = Header(None, alias="X-Attempt-Token"),
) -> AttemptEventResponse:
    """Ingest anti-cheat telemetry events (background, focus loss, screenshot, overlay)."""
    token = _extract_token(authorization, x_attempt_token)
    service = QuizService(db)
    recorded, score, current_state = await service.record_event(
        attempt_id=attempt_id,
        student_id=current_user.id,
        event_type=payload.type,
        meta=payload.meta,
        token=token,
    )
    return AttemptEventResponse(
        recorded=recorded,
        integrity_score=score,
        state=current_state,
    )


@router.post(
    "/attempts/{attempt_id}/submit",
    response_model=SubmitAttemptResponse,
    status_code=status.HTTP_200_OK,
)
async def submit_quiz_attempt(
    attempt_id: uuid.UUID,
    current_user: Annotated[User, Depends(require_role("student"))],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    authorization: str | None = Header(None),
    x_attempt_token: str | None = Header(None, alias="X-Attempt-Token"),
) -> SubmitAttemptResponse:
    """Finalize quiz attempt, compute auto-grade score, emit learning signals, and unlock review."""
    token = _extract_token(authorization, x_attempt_token)
    service = QuizService(db)
    try:
        return await service.submit_attempt(
            attempt_id=attempt_id,
            student_id=current_user.id,
            token=token,
        )
    except HTTPException:
        raise
    except TimeoutError as exc:
        logger.warning("Database timeout during quiz submit (%s); returning retryable 503", exc)
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            headers={"Retry-After": "1"},
            detail={
                "code": "DB_CONGESTION_RETRYABLE",
                "message": "Database connection pool is temporarily congested. Please retry submit.",
                "retryable": True,
            },
        ) from exc
    except Exception as exc:
        err_str = str(exc).lower()
        if any(term in err_str for term in ("timeout", "deadlock", "connection", "lock", "pool")):
            logger.warning(
                "Transient database contention during quiz submit (%s); returning retryable 503",
                exc,
            )
            raise HTTPException(
                status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
                headers={"Retry-After": "1"},
                detail={
                    "code": "DB_CONTENTION_RETRYABLE",
                    "message": "Database is temporarily congested under concurrency. Please retry submit.",
                    "retryable": True,
                },
            ) from exc
        raise


@router.get(
    "/attempts/{attempt_id}/review",
    response_model=AttemptReviewResponse,
    status_code=status.HTTP_200_OK,
)
async def review_quiz_attempt(
    attempt_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> AttemptReviewResponse:
    """Get full quiz review with correct answers and explanations.

    Rule 6: Strictly rejects with 403 FORBIDDEN while attempt is active!
    """
    service = QuizService(db)
    return await service.review_attempt(
        attempt_id=attempt_id,
        user=current_user,
    )


@router.post(
    "/attempts/{attempt_id}/allow",
    response_model=dict[str, Any],
    status_code=status.HTTP_200_OK,
    tags=["Quiz"],
)
async def allow_quiz_attempt(
    attempt_id: uuid.UUID,
    payload: AllowAttemptRequest,
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
) -> dict[str, Any]:
    """Parent or admin override to allow an attempt that was warned, paused, or invalidated."""
    service = QuizService(db)
    attempt = await service.allow_attempt(attempt_id, current_user, payload.reason)
    return {
        "attempt_id": str(attempt.id),
        "state": attempt.state,
        "integrity_score": attempt.integrity_score,
        "invalid_reason": attempt.invalid_reason,
        "allowed": True,
    }


# ---------------------------------------------------------------------------
# Internal Gateway & Chat Support Endpoints
# ---------------------------------------------------------------------------


@router.get(
    "/internal/quiz/students/{student_id}/active-attempt",
    response_model=dict[str, Any],
    status_code=status.HTTP_200_OK,
)
async def is_assessed_attempt_active(
    student_id: uuid.UUID,
    db: Annotated[AsyncSession, Depends(get_db_session)],
    _service_token: Annotated[dict[str, Any], Depends(require_internal_service_token)],
) -> dict[str, Any]:
    """Internal service endpoint used by gateway/chat to detect active assessed attempts."""
    service = QuizService(db)
    is_active = await service.is_assessed_attempt_active(student_id)
    attempt_info: dict[str, Any] = {
        "student_id": str(student_id),
        "is_active": is_active,
        "attempt_id": None,
        "deadline_at": None,
        "mode": None,
        "state": None,
    }
    if is_active:
        stmt = (
            select(QuizAttempt)
            .where(
                QuizAttempt.student_id == student_id,
                QuizAttempt.state.in_(OPEN_ATTEMPT_STATES),
                QuizAttempt.mode == "assessed",
            )
            .limit(1)
        )
        res = await db.execute(stmt)
        attempt = res.scalar_one_or_none()
        if attempt:
            attempt_info.update(
                {
                    "attempt_id": str(attempt.id),
                    "deadline_at": attempt.deadline_at.isoformat() if attempt.deadline_at else None,
                    "mode": attempt.mode,
                    "state": attempt.state,
                }
            )

    return attempt_info


def _cq_parts(question: str) -> list[dict[str, Any]]:
    """ক/খ/গ/ঘ part structure of a creative question, when present."""
    import re as _re

    marks = {"ক": 1, "খ": 2, "গ": 3, "ঘ": 4}
    hits = list(_re.finditer(r"\(([কখগঘ])\)\s*", question or ""))
    parts = []
    for i, m in enumerate(hits):
        end = hits[i + 1].start() if i + 1 < len(hits) else len(question)
        text = question[m.end() : end].strip()
        text = _re.sub(r"\s*\([1-4]\)\s*$", "", text).strip()
        if text:
            parts.append({"part": m.group(1), "marks": marks[m.group(1)], "text": text})
    return parts if len(parts) >= 2 else []


@router.get("/written-questions", response_model=dict[str, Any])
async def written_questions(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    subject: str | None = None,
    level: str | None = None,
    board: bool | None = None,
    class_level: int | None = None,
    format: str | None = None,
    chapter: str | None = None,
    limit: int = 20,
) -> dict[str, Any]:
    """Written (broad) practice questions, filtered by subject/class/format.

    Format semantics (verified against the banks): `short` is a synonym
    group [short, short_answer] (Drive bank uses short_answer, the old
    exact filter silently missed 420 rows); `homework` and
    `creative_part` (CQ) are exact first, then top up from the other
    CQ/homework formats within the same subject+class when the exact
    pool is smaller than `limit` -- disclosed via matched_scope, never
    a silently wrong subject/class. An unmappable subject returns an
    honest empty result instead of other subjects' questions.
    """
    if class_level is not None and class_level >= 11:
        from core.hsc.router import hsc_questions_scoped

        _items, _counts = hsc_questions_scoped(
            class_level, subject, chapter, max(1, min(limit, 50)), format=format or "short"
        )
        _items = [{**_i, "parts": _cq_parts(_i.get("question") or "")} for _i in _items]
        return {
            "total": len(_items),
            "exact_total": len(_items),
            "items": _items,
            "matched_scope": (next(reversed(_counts), "none") if _counts else "none"),
            "scope_counts": _counts,
            "requested_format": format,
            "formats_served": sorted({str(_i.get("format")) for _i in _items}),
        }
    from sqlalchemy import func as _func
    from sqlalchemy import or_ as _or

    from core.quiz.models import Question, QuestionKey
    from core.quiz.seed_bank import (
        ensure_class6_10_qbank,
        ensure_drive_qbank,
        ensure_open_qbanks,
    )
    from core.quiz.topic_bank import (
        chapter_tokens,
        class_level_values,
        generic_explanation,
        subject_slugs,
    )

    try:
        await ensure_drive_qbank(db)
        await ensure_class6_10_qbank(db)
        await ensure_open_qbanks(db)
        await db.commit()
    except Exception:
        await db.rollback()
        logger.exception("drive qbank seed failed (written)")
    want = max(1, min(limit, 50))
    slugs = subject_slugs(subject)
    if subject and not slugs:
        return {
            "total": 0,
            "items": [],
            "matched_scope": "none",
            "requested_format": format,
            "formats_served": [],
        }
    class_values = class_level_values(class_level)
    tokens = chapter_tokens(chapter)

    _FORMAT_GROUPS: dict[str, tuple[list[str], list[str]]] = {
        # requested -> (exact formats, disclosed top-up formats).
        # creative_part (CQ) exact first; subjects with no exact CQ in
        # the bank (Accounting/Civics, live 2026-12-25) top up from
        # same subject+class homework/broad/short, disclosed via
        # matched_scope/formats_served + exact_total -- never empty
        # Practice, never another subject/class.
        "short": (["short", "short_answer"], ["numerical"]),
        "homework": (["homework"], ["creative_part", "broad"]),
        "creative_part": (["creative_part"], ["homework", "broad", "short", "short_answer"]),
        "cq": (["creative_part"], ["homework", "broad", "short", "short_answer"]),
        "broad": (["broad"], ["creative_part", "homework"]),
        "numerical": (["numerical"], ["short_answer", "short"]),
    }
    exact_formats, fallback_formats = _FORMAT_GROUPS.get(
        format or "", ([format] if format else [], [])
    )

    def _base(formats: list[str], use_chapter: bool = True) -> Any:
        stmt = (
            select(Question, QuestionKey)
            .join(QuestionKey, QuestionKey.question_id == Question.id, isouter=True)
            .where(
                Question.type == "broad",
                Question.origin.in_(
                    ["drive-qbank", "class6-10-qbank", "nctbench-qbank", "benqa-qbank"]
                ),
                Question.review_status == "approved",
            )
        )
        if slugs:
            stmt = stmt.where(Question.rubric["subject"].astext.in_(slugs))
        if level in ("easy", "medium", "hard"):
            stmt = stmt.where(Question.rubric["level"].astext == level)
        if board:
            stmt = stmt.where(Question.rubric["board"].astext == "true")
        if class_values:
            stmt = stmt.where(Question.rubric["class_level"].astext.in_(class_values))
        if use_chapter and tokens:
            stmt = stmt.where(
                _or(*[Question.rubric["chapter"].astext.ilike(f"%{tok}%") for tok in tokens])
            )
        if formats:
            stmt = stmt.where(Question.rubric["format"].astext.in_(formats))
        return stmt

    rows: list = []
    seen: set[str] = set()
    matched = "format" if format else "subject+class" if class_values else "subject"
    total = 0
    scope_counts: dict[str, int] = {}
    tiers: list[tuple[str, list[str], bool]] = []
    if tokens:
        tiers.append(("chapter+class" if class_values else "chapter", exact_formats, True))
    if tokens and fallback_formats:
        tiers.append(("chapter+format_fallback", fallback_formats, True))
    tiers.append(("subject+class" if class_values else "subject", exact_formats, False))
    if fallback_formats:
        tiers.append(
            (
                "subject+class+format_fallback" if class_values else "subject+format_fallback",
                fallback_formats,
                False,
            )
        )
    if exact_formats:
        # Honest exact-format pool size (subject+class), never the
        # padded fallback count relabelled as the requested format.
        total = (
            await db.execute(
                select(_func.count()).select_from(_base(exact_formats, False).subquery())
            )
        ).scalar() or 0
    for scope, formats, use_chapter in tiers:
        if len(rows) >= want:
            break
        if rows and tokens and not use_chapter:
            break  # chapter named: no other-chapter top-up
        stmt = _base(formats, use_chapter)
        found = (await db.execute(stmt.order_by(_func.random()).limit(want * 3))).all()
        added = 0
        for q, k in found:
            key = " ".join(str((q.stem or {}).get("text", "")).lower().split())
            if key in seen:
                continue
            seen.add(key)
            rows.append((q, k))
            added += 1
            if len(rows) >= want:
                break
        if added:
            scope_counts[scope] = scope_counts.get(scope, 0) + added
            matched = scope if not format or "fallback" in scope or not tokens else scope
    items = []
    for q, k in rows[:want]:
        rubric = q.rubric or {}
        model_answer = (k.correct_text if k else None) or (q.explanation or {}).get("text", "")
        # Real chapter number / printed page when the bank carries
        # them (audit 2026-12-26: CQ showed Chapter 0 / page 0).
        # Unknown stays null so the UI omits it instead of printing 0.
        from core.curriculum.nctb_subjects import parse_chapter_number

        _page = rubric.get("printed_page") or rubric.get("page") or rubric.get("source_page")
        try:
            _page = int(_page) if _page else None
        except (TypeError, ValueError):
            _page = None
        items.append(
            {
                "id": str(q.id),
                "question": (q.stem or {}).get("text", ""),
                "subject": rubric.get("subject"),
                "chapter": rubric.get("chapter"),
                "chapter_number": parse_chapter_number(
                    None, rubric.get("chapter"), rubric.get("chapter_number")
                ),
                "printed_page": _page or None,
                "level": rubric.get("level"),
                "board": bool(rubric.get("board")),
                "format": rubric.get("format"),
                "part": rubric.get("part"),
                "parts": _cq_parts((q.stem or {}).get("text", "")),
                "class_level": rubric.get("class_level"),
                "model_answer": model_answer,
                "explanation": generic_explanation(
                    (q.explanation or {}).get("text", ""),
                    correct_answer=model_answer,
                    chapter=rubric.get("chapter"),
                    subject=rubric.get("subject"),
                    language=q.language,
                ),
                "attribution": rubric.get("attribution"),
                "license": rubric.get("license"),
                "source_dataset": rubric.get("source_dataset"),
                "source_url": rubric.get("source_url"),
            }
        )
    return {
        "total": len(items),
        "exact_total": total,
        "items": items,
        "matched_scope": matched if items else "none",
        "scope_counts": scope_counts,
        "requested_format": format,
        "formats_served": sorted({str(i["format"]) for i in items}),
    }


@router.get("/topic-questions", response_model=dict[str, Any])
async def topic_questions(
    current_user: Annotated[User, Depends(get_current_user)],
    db: Annotated[AsyncSession, Depends(get_db_session)],
    subject: str | None = None,
    chapter: str | None = None,
    class_level: int | None = None,
    language: str | None = None,
    limit: int = 20,
) -> dict[str, Any]:
    """Post-study MCQ for one routine topic/chapter, from the full bank.

    Serves 20 by default (max 50). Study-loop topics have no concept/
    chapter id, so matching is subject+chapter-title+class with a
    top-up ladder whose floor is subject+class: chapter+class first,
    then subject+class (language relaxed only after that, disclosed).
    It never silently serves another subject or class; `matched_scope`
    names the widest tier actually used and `scope_counts` shows how
    many came from each tier. Practice pool only.
    """
    if class_level is not None and class_level >= 11:
        from core.hsc.router import hsc_questions_scoped

        _items, _counts = hsc_questions_scoped(
            class_level, subject, chapter, max(1, min(limit, 50)), format="mcq"
        )
        return {
            "total": len(_items),
            "items": _items,
            "matched_scope": (next(reversed(_counts), "none") if _counts else "none"),
            "scope_counts": _counts,
        }
    from sqlalchemy import func as _func
    from sqlalchemy import or_ as _or

    from core.quiz.models import Question, QuestionKey
    from core.quiz.seed_bank import (
        ensure_class6_10_qbank,
        ensure_drive_qbank,
        ensure_open_qbanks,
    )
    from core.quiz.topic_bank import (
        chapter_tokens,
        class_level_values,
        generic_explanation,
        subject_slugs,
    )

    try:
        await ensure_drive_qbank(db)
        await ensure_class6_10_qbank(db)
        await ensure_open_qbanks(db)
        await db.commit()
    except Exception:
        await db.rollback()
        logger.exception("qbank seed failed (topic-questions)")
    slugs = subject_slugs(subject)
    tokens = chapter_tokens(chapter)
    class_values = class_level_values(class_level)
    want = max(1, min(limit, 50))
    if subject and not slugs:
        return {"total": 0, "matched_scope": "none", "scope_counts": {}, "items": []}

    def _base(use_language: bool = True) -> Any:
        stmt = (
            select(Question, QuestionKey)
            .join(QuestionKey, QuestionKey.question_id == Question.id, isouter=True)
            .where(
                Question.type == "mcq",
                Question.review_status == "approved",
                Question.pool.in_(["practice", "both"]),
            )
        )
        if slugs:
            stmt = stmt.where(Question.rubric["subject"].astext.in_(slugs))
        if use_language and language in ("bn", "en"):
            stmt = stmt.where(Question.language == language)
        return stmt

    chapter_name = ""
    if chapter:
        chapter_name = str(chapter).strip()
        for _sep in (" — ", " – ", " - "):
            if _sep in chapter_name:
                chapter_name = chapter_name.rsplit(_sep, 1)[-1].strip()
                break
        import re as _re_ch

        chapter_name = _re_ch.sub(
            r"^(?:chapter|ch|অধ্যায়|অধ্যায়)\s*[0-9০-৯]+\s*[:.\-–]?\s*", "", chapter_name, flags=_re_ch.I
        ).strip()
        if len(chapter_name) < 3 or chapter_name.isdigit():
            chapter_name = ""
    scopes: list[tuple[str, Any]] = []
    for use_language in (True, False):
        suffix = "" if use_language or language not in ("bn", "en") else "+language_relaxed"
        if chapter_name and class_values:
            scopes.append(
                (
                    f"exact-chapter+class{suffix}",
                    lambda st: st.where(
                        Question.rubric["class_level"].astext.in_(class_values),
                        Question.rubric["chapter"].astext.ilike(f"%{chapter_name}%"),
                    ),
                )
            )
        elif chapter_name:
            scopes.append(
                (
                    f"exact-chapter{suffix}",
                    lambda st: st.where(
                        Question.rubric["chapter"].astext.ilike(f"%{chapter_name}%")
                    ),
                )
            )
        if tokens and class_values:
            scopes.append(
                (
                    f"chapter+class{suffix}",
                    lambda st: st.where(
                        Question.rubric["class_level"].astext.in_(class_values),
                        _or(*[Question.rubric["chapter"].astext.ilike(f"%{t}%") for t in tokens]),
                    ),
                )
            )
        elif tokens:
            scopes.append(
                (
                    f"chapter{suffix}",
                    lambda st: st.where(
                        _or(*[Question.rubric["chapter"].astext.ilike(f"%{t}%") for t in tokens])
                    ),
                )
            )
        if class_values:
            scope_name = "subject+class" if slugs else "class"
            scopes.append(
                (
                    f"{scope_name}{suffix}",
                    lambda st: st.where(Question.rubric["class_level"].astext.in_(class_values)),
                )
            )
        elif slugs:
            scopes.append((f"subject{suffix}", lambda st: st))
        if language not in ("bn", "en"):
            break

    rows: list = []
    seen: set[str] = set()
    matched = "none"
    scope_counts: dict[str, int] = {}
    for name, refine in scopes:
        if len(rows) >= want:
            break
        if rows and chapter_name and name.startswith(("subject", "class")):
            break  # chapter named: serve fewer, never other chapters
        use_language = not name.endswith("+language_relaxed")
        stmt = refine(_base(use_language)).order_by(_func.random()).limit(want * 3)
        found = list((await db.execute(stmt)).all())
        added = 0
        for q, k in found:
            # Skip unusable rows here so they never eat a slot.
            options = q.options or []
            if len(options) < 2 or not (k and k.correct_option_id):
                continue
            if not any(o.get("id") == k.correct_option_id for o in options):
                continue
            key = " ".join(str((q.stem or {}).get("text", "")).lower().split())
            if key in seen:
                continue
            seen.add(key)
            rows.append((q, k))
            added += 1
            if len(rows) >= want:
                break
        if added:
            matched = name
            scope_counts[name] = added
    items = []
    for q, k in rows[:want]:
        options = [o.get("text", "") for o in (q.options or [])]
        correct_index = next(
            i for i, o in enumerate(q.options or []) if o.get("id") == k.correct_option_id
        )
        rubric = q.rubric or {}
        items.append(
            {
                "id": str(q.id),
                "question": (q.stem or {}).get("text", ""),
                "options": options,
                "correct_index": correct_index,
                "explanation": generic_explanation(
                    (q.explanation or {}).get("text", ""),
                    correct_answer=options[correct_index],
                    chapter=rubric.get("chapter"),
                    subject=rubric.get("subject"),
                    language=q.language,
                ),
                "subject": rubric.get("subject"),
                "chapter": rubric.get("chapter"),
                "level": rubric.get("level"),
                "board": bool(rubric.get("board")),
                "class_level": rubric.get("class_level"),
                "language": q.language,
                "attribution": rubric.get("attribution"),
                "license": rubric.get("license"),
            }
        )
    return {
        "total": len(items),
        "matched_scope": matched,
        "scope_counts": scope_counts,
        "items": items,
    }
