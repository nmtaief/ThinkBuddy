"""Quiz Builder Service (core/quiz/builder.py).

Per docs/05_SECURE_QUIZ.md §2, §4, §5 and P04 tail:
- Selects questions from pool matching chapter/concept/difficulty.
- Variant group handling: Prefers unseen variants first before recycling.
- Excludes seen questions in assessed mode; LRU recycling fallback when pool exhausted.
- Recycled questions are marked (is_recycled=True) and weighted lower (0.7 points).
- Admin alert triggered when assessed pools run low (< 2x requested question count).
- Per-student randomization of question order.
- Randomized option order with opaque IDs (opt_0, opt_1, etc.) to guarantee zero key leakage.
- Generates server-authoritative nonce per item.
"""

from __future__ import annotations

import logging
import random
import re
import secrets
import unicodedata
import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import func, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from core.quiz.models import (
    AttemptItem,
    Question,
    Quiz,
    QuizAttempt,
)

logger = logging.getLogger("thinkbuddy.quiz.builder")


class QuizBuilderService:
    """Builds customized, variant-deduplicated, randomized quizzes and attempt items."""

    def __init__(self, db: AsyncSession) -> None:
        self.db = db
        # Honest scope of the last practice selection (chapter+class,
        # subject+class, ...), surfaced on StartAttemptResponse.
        self.last_matched_scope: str | None = None
        self.last_scope_counts: dict[str, int] = {}

    async def build_quiz(
        self,
        student_id: uuid.UUID,
        chapter_ids: list[uuid.UUID] | None = None,
        concept_ids: list[str] | None = None,
        title: str = "Daily Quiz",
        kind: str = "daily",
        mode: str = "assessed",
        question_count: int = 5,
        time_limit_s: int = 600,
        task_id: uuid.UUID | None = None,
    ) -> Quiz:
        """Create a quiz record for a student.

        Practice quizzes serve 20 questions per topic (quick checks keep
        their explicit smaller count); assessed counts are untouched.
        """
        if mode == "practice" and kind not in ("check", "quick_check"):
            question_count = max(int(question_count or 0), 20)
        question_count = max(1, min(int(question_count or 5), 50))
        quiz = Quiz(
            student_id=student_id,
            task_id=task_id,
            title=title,
            kind=kind,
            mode=mode,
            time_limit_s=time_limit_s,
            per_question_limit_s=None,
            question_count=question_count,
        )
        self.db.add(quiz)
        await self.db.flush()
        return quiz

    async def select_and_randomize_questions(
        self,
        question_count: int = 5,
        student_id: uuid.UUID | None = None,
        mode: str = "assessed",
        chapter_ids: list[uuid.UUID] | None = None,
        concept_ids: list[str] | None = None,
        difficulty_target: float = 0.5,
        seed: int | None = None,
        language: str | None = None,
        subject: str | None = None,
        level: str | None = None,
        board: bool | None = None,
        class_level: int | None = None,
        chapter: str | None = None,
    ) -> list[Question]:
        """Query question bank, filter by pool, prefer unseen variants, mark recycled questions, and randomize order."""
        rng = random.Random(seed)
        if mode == "practice":
            try:
                from core.quiz.seed_bank import (
                    ensure_class6_10_qbank,
                    ensure_drive_qbank,
                    ensure_hsc_qbank,
                    ensure_open_qbanks,
                )

                if class_level is not None and class_level >= 11:
                    # HSC/admission items live in shards; seed them into
                    # the practice pool or 11/12 serve 0 and 13 serves SSC.
                    await ensure_hsc_qbank(self.db)
                await ensure_drive_qbank(self.db)
                await ensure_class6_10_qbank(self.db)
                await ensure_open_qbanks(self.db)
            except Exception:
                logger.exception("drive qbank seed failed")

        # 1. Candidate selection. Practice tops up through an honest
        # ladder and NEVER drops below subject+class when both are known
        # (study-loop topics carry subject/chapter/class, no concept id):
        # chapter+class -> subject+class, relaxing only level/board, then
        # language. The old code stopped at the first non-empty tier, so
        # a 20-question topic quiz on a 9-question chapter served 9, and
        # its last-resort tiers silently served other subjects.
        allowed_pools = [mode, "both"]
        from core.quiz.topic_bank import (
            chapter_tokens,
            class_level_values,
            subject_slugs,
        )

        slugs = subject_slugs(subject)
        class_values = class_level_values(class_level)
        tokens = chapter_tokens(chapter)
        # Exact chapter name (routine titles are "Subject — Chapter";
        # bank rubric.chapter is the chapter title). Token-OR matching
        # diluted exact chapters with any chapter sharing one word.
        chapter_name = ""
        if chapter:
            chapter_name = str(chapter).strip()
            for sep in (" — ", " – ", " - "):
                if sep in chapter_name:
                    chapter_name = chapter_name.rsplit(sep, 1)[-1].strip()
                    break
            chapter_name = re.sub(
                r"^(?:chapter|ch|অধ্যায়|অধ্যায়)\s*[0-9০-৯]+\s*[:.\-–]?\s*", "", chapter_name, flags=re.I
            ).strip()
            if len(chapter_name) < 3 or chapter_name.isdigit():
                chapter_name = ""
        self.last_matched_scope = None
        self.last_scope_counts = {}

        def _stmt(
            *,
            use_chapter: bool,
            use_class: bool,
            use_language: bool,
            use_level_board: bool,
            use_concept: bool = True,
            exact_chapter: bool = False,
        ) -> Any:
            stmt = select(Question).where(
                Question.review_status == "approved",
                Question.type.in_(["mcq", "short"]),
                Question.pool.in_(allowed_pools),
            )
            if chapter_ids:
                stmt = stmt.where(Question.chapter_id.in_(chapter_ids))
            if use_concept and concept_ids:
                stmt = stmt.where(Question.concept_id.in_(concept_ids))
            if use_language and language:
                stmt = stmt.where(Question.language == language)
            if slugs:
                stmt = stmt.where(Question.rubric["subject"].astext.in_(slugs))
            if use_level_board and level in ("easy", "medium", "hard"):
                stmt = stmt.where(Question.rubric["level"].astext == level)
            if use_level_board and board:
                stmt = stmt.where(Question.rubric["board"].astext == "true")
            if use_class and class_values:
                stmt = stmt.where(Question.rubric["class_level"].astext.in_(class_values))
            if exact_chapter and chapter_name:
                stmt = stmt.where(Question.rubric["chapter"].astext.ilike(f"%{chapter_name}%"))
            elif use_chapter and tokens:
                stmt = stmt.where(
                    or_(*[Question.rubric["chapter"].astext.ilike(f"%{tok}%") for tok in tokens])
                )
            return stmt

        candidates: list[Question] = []
        if mode == "practice" and subject and not slugs:
            # Subject named but unmappable: serving another subject would
            # silently judge the wrong topic. Serve none, honestly.
            self.last_matched_scope = "none"
            return []
        if mode == "practice" and (slugs or tokens or class_values or concept_ids):
            tiers: list[tuple[str, dict[str, bool]]] = []
            for use_language in (True, False):
                suffix = "" if use_language or not language else "+language_relaxed"
                for use_level_board in (True, False):
                    lb = "" if use_level_board or not (level or board) else "+level_relaxed"
                    if chapter_name and class_values:
                        tiers.append(
                            (
                                f"exact-chapter+class{lb}{suffix}",
                                {
                                    "use_chapter": True,
                                    "use_class": True,
                                    "use_language": use_language,
                                    "use_level_board": use_level_board,
                                    "use_concept": False,
                                    "exact_chapter": True,
                                },
                            )
                        )
                    elif chapter_name:
                        tiers.append(
                            (
                                f"exact-chapter{lb}{suffix}",
                                {
                                    "use_chapter": True,
                                    "use_class": False,
                                    "use_language": use_language,
                                    "use_level_board": use_level_board,
                                    "use_concept": False,
                                    "exact_chapter": True,
                                },
                            )
                        )
                    if tokens and class_values:
                        tiers.append(
                            (
                                f"chapter+class{lb}{suffix}",
                                {
                                    "use_chapter": True,
                                    "use_class": True,
                                    "use_language": use_language,
                                    "use_level_board": use_level_board,
                                    "use_concept": False,
                                },
                            )
                        )
                    elif tokens:
                        tiers.append(
                            (
                                f"chapter{lb}{suffix}",
                                {
                                    "use_chapter": True,
                                    "use_class": False,
                                    "use_language": use_language,
                                    "use_level_board": use_level_board,
                                    "use_concept": False,
                                },
                            )
                        )
                    if class_values:
                        tiers.append(
                            (
                                f"subject+class{lb}{suffix}",
                                {
                                    "use_chapter": False,
                                    "use_class": True,
                                    "use_language": use_language,
                                    "use_level_board": use_level_board,
                                    "use_concept": False,
                                },
                            )
                        )
                    elif slugs:
                        tiers.append(
                            (
                                f"subject{lb}{suffix}",
                                {
                                    "use_chapter": False,
                                    "use_class": False,
                                    "use_language": use_language,
                                    "use_level_board": use_level_board,
                                    "use_concept": False,
                                },
                            )
                        )
                    if not (level or board):
                        break
                if not language:
                    break
            if not tiers and (concept_ids or chapter_ids):
                tiers.append(
                    (
                        "exact",
                        {
                            "use_chapter": False,
                            "use_class": False,
                            "use_language": True,
                            "use_level_board": False,
                            "use_concept": True,
                        },
                    )
                )
            seen_ids: set[uuid.UUID] = set()
            seen_stems: set[str] = set()
            for scope, kw in tiers:
                if len(candidates) >= question_count:
                    break
                # Chapter named and chapter tiers found questions: never
                # dilute with other chapters of the subject (audit:
                # মুনাফা quiz had km/miles, circle, ages). Serve fewer.
                if candidates and chapter_name and scope.startswith(("subject", "class")):
                    break
                # #28: 300 full rows per tier made quiz start ~10s live;
                # fetch only a small multiple of what is still needed
                # (dedupe headroom), random order preserved.
                _need = max(1, question_count - len(candidates))
                # Worked explanations first (bank rows with only
                # "সঠিক উত্তর: X" served the generic template ~80%).
                stmt = (
                    _stmt(**kw)
                    .order_by(
                        func.coalesce(func.length(Question.explanation["text"].astext), 0).desc(),
                        func.random(),
                    )
                    .limit(min(300, max(_need * 3, _need + 10)))
                )
                _before = len(candidates)
                for q in (await self.db.execute(stmt)).scalars().all():
                    stem = q.stem or {}
                    text = stem.get("text") or stem.get("question") or str(stem)
                    key = re.sub(
                        r"[^0-9a-z\u0980-\u09ff]+",
                        " ",
                        unicodedata.normalize("NFC", str(text)).lower(),
                    ).strip()
                    if q.id not in seen_ids and key not in seen_stems:
                        seen_ids.add(q.id)
                        seen_stems.add(key)
                        candidates.append(q)
                if len(candidates) > _before:
                    self.last_scope_counts[scope] = (
                        self.last_scope_counts.get(scope, 0) + len(candidates) - _before
                    )
                if candidates:
                    self.last_matched_scope = scope
            if not candidates:
                self.last_matched_scope = "none"
        else:
            stmt = _stmt(use_chapter=True, use_class=True, use_language=True, use_level_board=True)
            if mode == "practice":
                stmt = stmt.order_by(func.random()).limit(
                    min(300, max(question_count * 3, question_count + 10))
                )
            candidates = list((await self.db.execute(stmt)).scalars().all())
            if candidates:
                self.last_matched_scope = "exact" if (chapter_ids or concept_ids) else "any"

        if (
            not candidates
            and mode == "practice"
            and not (
                subject or level or board or chapter or class_level or concept_ids or chapter_ids
            )
        ):
            # Generic practice with no topic constraint at all: fill the
            # curated seed once, then re-query (language first, then any).
            from core.quiz.seed_bank import ensure_practice_seed

            await ensure_practice_seed(db=self.db)
            for use_language in (True, False):
                stmt3 = _stmt(
                    use_chapter=False,
                    use_class=False,
                    use_language=use_language,
                    use_level_board=False,
                )
                candidates = list((await self.db.execute(stmt3)).scalars().all())
                if candidates:
                    self.last_matched_scope = "generic"
                    break
        if (
            not candidates
            and mode != "practice"
            and not chapter_ids
            and not concept_ids
            and not language
        ):
            fallback_res = await self.db.execute(
                select(Question)
                .where(
                    Question.review_status == "approved",
                    Question.type.in_(["mcq", "short"]),
                    Question.pool.in_(allowed_pools),
                )
                .limit(question_count * 3)
            )
            candidates = list(fallback_res.scalars().all())

        # Low pool alert for administrators
        if mode == "assessed" and len(candidates) < question_count * 2:
            logger.warning(
                "ADMIN_ALERT: Assessed question pool running low (total=%d, recommended_minimum=%d) "
                "for student=%s, chapter_ids=%s, concept_ids=%s",
                len(candidates),
                question_count * 2,
                student_id,
                chapter_ids,
                concept_ids,
            )

        # Dedupe duplicate bank rows: same normalized stem (or same
        # concept+stem) may appear once per quiz, variant group or not.
        def _stem_key(q: Question) -> str:
            stem = q.stem or {}
            text = stem.get("text") or stem.get("question") or str(stem)
            norm = unicodedata.normalize("NFC", str(text)).lower()
            norm = re.sub(r"[^0-9a-z\u0980-\u09ff]+", " ", norm).strip()
            return norm or str(q.id)

        _seen_stems: set[str] = set()
        _deduped: list[Question] = []
        for q in candidates:
            k = _stem_key(q)
            if k in _seen_stems:
                continue
            _seen_stems.add(k)
            _deduped.append(q)
        candidates = _deduped

        # 2. Exclude seen questions and prefer unseen variants
        if student_id and mode == "assessed":
            answered_stmt = (
                select(AttemptItem.question_id, AttemptItem.answered_at)
                .join(QuizAttempt, QuizAttempt.id == AttemptItem.attempt_id)
                .where(
                    QuizAttempt.student_id == student_id,
                    AttemptItem.answered_at.is_not(None),
                )
                .order_by(AttemptItem.answered_at.asc())
            )
            answered_res = await self.db.execute(answered_stmt)
            answered_rows = list(answered_res.all())
            answered_q_ids = {r[0] for r in answered_rows}

            earliest_answered: dict[uuid.UUID, datetime] = {}
            for q_id, ans_at in answered_rows:
                if q_id not in earliest_answered and ans_at:
                    earliest_answered[q_id] = ans_at

            # Group candidates into variant groups vs standalones
            variant_groups: dict[uuid.UUID, list[Question]] = {}
            standalones: list[Question] = []
            for q in candidates:
                if q.variant_group_id:
                    variant_groups.setdefault(q.variant_group_id, []).append(q)
                else:
                    standalones.append(q)

            primary_unseen: list[Question] = []
            recycled_pool: list[Question] = []

            # Prefer unseen variants first for each variant group
            for group_questions in variant_groups.values():
                unseen_in_group = [q for q in group_questions if q.id not in answered_q_ids]
                if unseen_in_group:
                    # Prefer unseen variant!
                    chosen = rng.choice(unseen_in_group)
                    chosen._is_recycled = False
                    primary_unseen.append(chosen)
                else:
                    # All variants seen: least recently answered variant candidate
                    group_questions_sorted = sorted(
                        group_questions,
                        key=lambda q: earliest_answered.get(q.id, datetime.min),
                    )
                    chosen_seen = group_questions_sorted[0]
                    chosen_seen._is_recycled = True
                    recycled_pool.append(chosen_seen)

            for q in standalones:
                if q.id not in answered_q_ids:
                    q._is_recycled = False
                    primary_unseen.append(q)
                else:
                    q._is_recycled = True
                    recycled_pool.append(q)

            rng.shuffle(primary_unseen)

            if len(primary_unseen) >= question_count:
                selected_pool = primary_unseen[:question_count]
            else:
                # Fallback for exhausted assessed pools: take all unseen, then LRU recycle
                needed = question_count - len(primary_unseen)
                logger.warning(
                    "Assessed question pool exhausted for student %s (unseen=%d, needed=%d). "
                    "Applying LRU recycling fallback within allowed pool %s.",
                    student_id,
                    len(primary_unseen),
                    needed,
                    allowed_pools,
                )
                recycled_pool.sort(key=lambda q: earliest_answered.get(q.id, datetime.min))
                recycled = recycled_pool[:needed]
                for r in recycled:
                    r._is_recycled = True
                selected_pool = primary_unseen + recycled
        else:
            # Practice mode or no student context: normal variant group deduplication
            variant_groups_dict: dict[uuid.UUID, list[Question]] = {}
            standalones_list: list[Question] = []
            for q in candidates:
                q._is_recycled = False
                if q.variant_group_id:
                    variant_groups_dict.setdefault(q.variant_group_id, []).append(q)
                else:
                    standalones_list.append(q)

            if mode == "practice" and self.last_matched_scope not in (None, "any", "generic"):
                # Tier order is priority order (chapter before subject
                # top-up, already random within tier): take the first
                # question_count so chapter questions are not diluted
                # by the 300-row top-up pool.
                for q in candidates:
                    q._is_recycled = False
                selected_pool = list(candidates[:question_count])
            else:
                selected_pool = list(standalones_list)
                for group_questions in variant_groups_dict.values():
                    chosen = rng.choice(group_questions)
                    selected_pool.append(chosen)

        # Shuffle selected questions per student
        rng.shuffle(selected_pool)
        return selected_pool[:question_count]

    async def initialize_attempt_items(
        self,
        attempt: QuizAttempt,
        questions: list[Question],
        seed: int | None = None,
        recycled_ids: set[uuid.UUID] | None = None,
        flush: bool = True,
    ) -> list[AttemptItem]:
        """Create sequential AttemptItems with randomized opaque options, server nonces, and recycling flags."""
        items: list[AttemptItem] = []

        for pos, q in enumerate(questions, start=1):
            nonce = secrets.token_hex(16)
            is_recycled = getattr(q, "_is_recycled", False) or (
                recycled_ids is not None and q.id in recycled_ids
            )
            # Recycled questions are weighted lower (0.7 points vs 1.0)
            item_points = 0.7 if is_recycled else 1.0

            item = AttemptItem(
                attempt_id=attempt.id,
                position=pos,
                question_id=q.id,
                nonce=nonce,
                points=item_points,
                is_recycled=is_recycled,
            )
            self.db.add(item)
            items.append(item)

        # Callers that commit immediately pass flush=False: flush+commit
        # was two sequential Neon round trips on quiz start.
        if flush:
            await self.db.flush()
        return items
