"""Curated practice seed bank.

Production Neon was migrated but never seeded, so practice attempts
returned total_items=0 in both languages. This idempotent seed fills
the bank only when no approved practice question exists; deterministic
UUIDs + ON CONFLICT DO NOTHING make concurrent first-starts safe.
Assessed pool is untouched (pool='practice').
"""

from __future__ import annotations

import json as _json
import os as _os
import uuid
from typing import Any

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from core.quiz.models import Question, QuestionKey

_NS = uuid.UUID("7c9e6679-7425-40de-944b-e07fc1f90ae7")

# Process-level memo: once a bank is confirmed present in the DB, skip the
# existence query on every quiz/topic/written request. Each Neon round
# trip is ~0.85s in production, and the six ensure_* checks were adding
# seconds to every practice start / topic-questions call.
_seeded: set[str] = set()

# Audit 2026-12-25 corrections to already-seeded rows (wrong key/typos).
# Applied once per process by source_id; data files carry the same fixes
# for fresh seeds.
_QUESTION_CORRECTIONS: dict[str, dict[str, Any]] = {
    "benqa-c8-math-bn-7cb41c3f": {
        "options": ["42", "47", "48.6", "49"],
        "correct_index": 2,
    },
    "benqa-c8-math-bn-4bb749d8": {"stem": "12 সে.মি. ব্যাসের বৃত্তের পরিধি কত? (π = 3.14)"},
    "benqa-c8-math-bn-32011b68": {
        "stem": "একটি সমবৃত্তভূমিক বেলনের ব্যাসার্ধ 4 সে.মি. এবং উচ্চতা 6 সে.মি.। বেলনটির সমগ্র পৃষ্ঠের ক্ষেত্রফল কত? (π = 3.14)"
    },
    "benqa-c8-math-bn-d281272b": {
        "stem": "সরল মুনাফা অথবা চক্রবৃদ্ধি মূলধন নির্ণয় করার সূত্র হচ্ছে- i. I = Pnr ii. A = P(1 - nr) iii. C = P(1 + r)^n নিচের কোনটি সঠিক?"
    },
    "math-0200": {"stem": "1, 4, 9, 16, 25, ... বর্গসংখ্যার প্যাটার্নে 10তম পদ কত?"},
    "math-0178": {"stem": "1, 4, 9, 16, 25, ... বর্গসংখ্যার প্যাটার্নে 17তম পদ কত?"},
}


async def apply_question_corrections(db: AsyncSession) -> None:
    if "question-corrections-v1" in _seeded:
        return
    rows = (
        (
            await db.execute(
                select(Question).where(
                    Question.rubric["source_id"].astext.in_(list(_QUESTION_CORRECTIONS))
                )
            )
        )
        .scalars()
        .all()
    )
    for q in rows:
        fix = _QUESTION_CORRECTIONS.get(str((q.rubric or {}).get("source_id"))) or {}
        if fix.get("stem"):
            q.stem = {"text": fix["stem"]}
        if fix.get("options"):
            q.options = [{"id": f"opt_{j}", "text": t} for j, t in enumerate(fix["options"])]
    if rows:
        await db.flush()
    _seeded.add("question-corrections-v1")


# (concept, language, stem, options, correct_index, explanation)
_BANK: list[tuple[str, str, str, list[str], int, str]] = [
    (
        "trigonometry",
        "bn",
        "tan(3A) = √3 হলে A = কত?",
        ["45°", "30°", "20°", "15°"],
        2,
        "tan 60° = √3, তাই 3A = 60°, A = 20°।",
    ),
    (
        "sets",
        "bn",
        "A = {1, 2} হলে A-এর উপসেট কয়টি?",
        ["2", "3", "4", "5"],
        2,
        "উপসেট সংখ্যা 2^n = 2^2 = 4।",
    ),
    (
        "pattern",
        "bn",
        "1 + 3 + 5 + … + 27 = কত?",
        ["169", "196", "225", "144"],
        1,
        "14টি বিজোড় সংখ্যার যোগফল = 14² = 196।",
    ),
    (
        "profit-loss",
        "bn",
        "500 টাকায় কিনে 600 টাকায় বিক্রি করলে লাভ কত?",
        ["50 টাকা", "100 টাকা", "150 টাকা", "600 টাকা"],
        1,
        "লাভ = 600 − 500 = 100 টাকা।",
    ),
    (
        "cell",
        "bn",
        "কোষের শক্তিঘর কোনটি?",
        ["নিউক্লিয়াস", "মাইটোকন্ড্রিয়া", "রাইবোসোম", "গলজি বস্তু"],
        1,
        "মাইটোকন্ড্রিয়ায় শক্তি উৎপন্ন হয়।",
    ),
    (
        "photosynthesis",
        "bn",
        "সালোকসংশ্লেষণে কোন গ্যাস নির্গত হয়?",
        ["কার্বন ডাই-অক্সাইড", "নাইট্রোজেন", "অক্সিজেন", "হাইড্রোজেন"],
        2,
        "সালোকসংশ্লেষণে অক্সিজেন নির্গত হয়।",
    ),
    (
        "grammar",
        "bn",
        "কোনটি বিশেষ্য পদ?",
        ["দ্রুত", "বই", "খায়", "সুন্দর"],
        1,
        "বই একটি বস্তুর নাম, তাই বিশেষ্য।",
    ),
    ("algebra", "bn", "3x − 7 = 20 হলে x = কত?", ["7", "8", "9", "10"], 2, "3x = 27, তাই x = 9।"),
    (
        "fraction",
        "bn",
        "3/4 + 5/6 − 1/3 = কত?",
        ["1 1/4", "1 1/2", "3/4", "2"],
        0,
        "সাধারণ হর 12: (9 + 10 − 4)/12 = 15/12 = 1 1/4।",
    ),
    (
        "motion",
        "bn",
        "120 km পথ 3 ঘণ্টায় গেলে বেগ কত?",
        ["30 km/h", "40 km/h", "50 km/h", "60 km/h"],
        1,
        "বেগ = 120/3 = 40 km/h।",
    ),
    (
        "geometry",
        "bn",
        "ত্রিভুজের তিন কোণের সমষ্টি কত?",
        ["90°", "180°", "270°", "360°"],
        1,
        "ত্রিভুজের কোণসমষ্টি 180°।",
    ),
    ("number", "bn", "কোনটি মৌলিক সংখ্যা?", ["21", "27", "29", "33"], 2, "29-এর ভাজক শুধু 1 ও 29।"),
    (
        "trigonometry",
        "en",
        "If tan(3A) = √3, then A = ?",
        ["45°", "30°", "20°", "15°"],
        2,
        "tan 60° = √3, so 3A = 60° and A = 20°.",
    ),
    (
        "sets",
        "en",
        "How many subsets does A = {1, 2} have?",
        ["2", "3", "4", "5"],
        2,
        "Subsets = 2^n = 2^2 = 4.",
    ),
    (
        "pattern",
        "en",
        "1 + 3 + 5 + … + 27 = ?",
        ["169", "196", "225", "144"],
        1,
        "Sum of first 14 odd numbers = 14² = 196.",
    ),
    (
        "profit-loss",
        "en",
        "Bought for 500 taka, sold for 600 taka. Profit?",
        ["50 taka", "100 taka", "150 taka", "600 taka"],
        1,
        "Profit = 600 − 500 = 100 taka.",
    ),
    (
        "cell",
        "en",
        "Which organelle is the powerhouse of the cell?",
        ["Nucleus", "Mitochondria", "Ribosome", "Golgi body"],
        1,
        "Mitochondria produce energy.",
    ),
    (
        "photosynthesis",
        "en",
        "Which gas is released in photosynthesis?",
        ["Carbon dioxide", "Nitrogen", "Oxygen", "Hydrogen"],
        2,
        "Photosynthesis releases oxygen.",
    ),
    (
        "grammar",
        "en",
        "Which word is a noun?",
        ["quickly", "book", "eats", "beautiful"],
        1,
        "Book names a thing, so it is a noun.",
    ),
    ("algebra", "en", "If 3x − 7 = 20, then x = ?", ["7", "8", "9", "10"], 2, "3x = 27, so x = 9."),
    (
        "fraction",
        "en",
        "3/4 + 5/6 − 1/3 = ?",
        ["1 1/4", "1 1/2", "3/4", "2"],
        0,
        "Common denominator 12: (9 + 10 − 4)/12 = 15/12 = 1 1/4.",
    ),
    (
        "motion",
        "en",
        "120 km in 3 hours. Speed?",
        ["30 km/h", "40 km/h", "50 km/h", "60 km/h"],
        1,
        "Speed = 120/3 = 40 km/h.",
    ),
    (
        "geometry",
        "en",
        "Sum of angles of a triangle?",
        ["90°", "180°", "270°", "360°"],
        1,
        "Triangle angles sum to 180°.",
    ),
    (
        "number",
        "en",
        "Which is a prime number?",
        ["21", "27", "29", "33"],
        2,
        "29 has only divisors 1 and 29.",
    ),
]


async def ensure_practice_seed(db: AsyncSession) -> int:
    """Insert seed bank if practice pool is empty. Returns rows present."""
    if "curated-seed" in _seeded:
        return 0
    existing = (
        await db.execute(
            select(Question.id)
            .where(
                Question.review_status == "approved",
                Question.type.in_(["mcq", "short"]),
                Question.pool.in_(["practice", "both"]),
            )
            .limit(1)
        )
    ).scalar_one_or_none()
    if existing:
        _seeded.add("curated-seed")
        return 0
    for i, (concept, lang, stem, options, correct, expl) in enumerate(_BANK):
        qid = uuid.uuid5(_NS, f"practice-seed-{lang}-{i}")
        opts = [{"id": f"opt_{j}", "text": t} for j, t in enumerate(options)]
        await db.execute(
            pg_insert(Question)
            .values(
                id=qid,
                type="mcq",
                concept_id=concept,
                difficulty=0.5,
                language=lang,
                stem={"text": stem},
                options=opts,
                rubric={},
                explanation={"text": expl},
                source_chunk_ids=[],
                origin="curated-seed",
                review_status="approved",
                pool="practice",
            )
            .on_conflict_do_nothing(index_elements=["id"])
        )
        await db.execute(
            pg_insert(QuestionKey)
            .values(
                id=uuid.uuid5(_NS, f"practice-seed-key-{lang}-{i}"),
                question_id=qid,
                correct_option_id=f"opt_{correct}",
                accepted_answers=[],
                grading_rules={},
                explanation={"text": expl},
            )
            .on_conflict_do_nothing(index_elements=["question_id"])
        )
    await db.flush()
    _seeded.add("curated-seed")
    return len(_BANK)


# --- Drive question bank (Class 9-10 Science) ---------------------------
# Source: Drive folder 1XslzaGbJq2UdkDWTydGM4QKVZ8cN3Vge
# physics/higher_math/general_math/chemistry/biology question_bank.jsonl
# 1715 rows -> 1711 after dedupe (4 duplicate stems), 0 invalid.
# Classification: difficulty level easy/medium/hard from source rubric;
# board=True = creative_part (সৃজনশীল CQ, the board-exam format; source
# has no board-year tag, so never labelled as a specific board/year).
# MCQ -> practice quiz; short/numerical/creative -> written (broad).
_DRIVE_NS = uuid.UUID("9b1deb4d-3b7d-4bad-9bdd-2b0d7b3dcb6d")
_LEVEL_DIFF = {"easy": 0.25, "medium": 0.55, "hard": 0.85}
_BN_OPT = {"ক": 0, "খ": 1, "গ": 2, "ঘ": 3}
_drive_cache: list[dict] | None = None


def _load_drive_bank() -> list[dict]:
    global _drive_cache
    if _drive_cache is None:
        path = _os.path.join(_os.path.dirname(__file__), "data", "drive_qbank.json")
        with open(path, encoding="utf-8") as fh:
            _drive_cache = _json.load(fh)
    return _drive_cache


async def ensure_drive_qbank(db: AsyncSession) -> int:
    """Idempotently seed Drive bank; returns rows inserted this call."""
    if "drive-qbank" in _seeded:
        return 0
    existing = (
        await db.execute(select(Question.id).where(Question.origin == "drive-qbank").limit(1))
    ).scalar_one_or_none()
    if existing:
        _seeded.add("drive-qbank")
        return 0
    rows = _load_drive_bank()
    q_values: list[Any] = []
    k_values: list[Any] = []
    for r in rows:
        qid = uuid.uuid5(_DRIVE_NS, r["id"])
        is_mcq = r["format"] == "mcq"
        stem_text = (f"{r['stimulus']}\n\n" if r.get("stimulus") else "") + r["question"]
        if r.get("part"):
            stem_text = f"({r['part']}) {stem_text}"
        expl = r["answer"] + ("\n" + "\n".join(r["steps"]) if r.get("steps") else "")
        q_values.append(
            {
                "id": qid,
                "type": "mcq" if is_mcq else "broad",
                "concept_id": (r["concepts"][0][:64] if r.get("concepts") else r["subject"]),
                "difficulty": _LEVEL_DIFF.get(r["level"], 0.5),
                "language": "bn",
                "stem": {"text": stem_text},
                "options": [
                    {"id": f"opt_{j}", "text": t} for j, t in enumerate(r["options"] or [])
                ],
                "rubric": {
                    "subject": r["subject"],
                    "level": r["level"],
                    "board": bool(r["board"]),
                    "chapter": r["chapter"],
                    "chapter_id": r["chapter_id"],
                    "format": r["format"],
                    "part": r.get("part"),
                    "cognitive": r.get("cognitive"),
                    "origin_kind": r.get("origin"),
                    "ref": r.get("ref"),
                    "source_id": r["id"],
                    "class_level": "9-10",
                },
                "explanation": {"text": expl},
                "source_chunk_ids": [],
                "origin": "drive-qbank",
                "review_status": "approved",
                "pool": "practice",
            }
        )
        k_values.append(
            {
                "id": uuid.uuid5(_DRIVE_NS, r["id"] + ":key"),
                "question_id": qid,
                "correct_option_id": (f"opt_{_BN_OPT[r['correct']]}" if is_mcq else None),
                "correct_text": None if is_mcq else r["answer"],
                "accepted_answers": [],
                "grading_rules": {},
                "explanation": {"text": expl},
            }
        )
    for i in range(0, len(q_values), 500):
        await db.execute(
            pg_insert(Question)
            .values(q_values[i : i + 500])
            .on_conflict_do_nothing(index_elements=["id"])
        )
    for i in range(0, len(k_values), 500):
        await db.execute(
            pg_insert(QuestionKey)
            .values(k_values[i : i + 500])
            .on_conflict_do_nothing(index_elements=["question_id"])
        )
    await db.flush()
    _seeded.add("drive-qbank")
    return len(q_values)


# --- Class 6-10 original bank -------------------------------------------
# 1,379 original questions generated from NCTB syllabus topics (graph v6
# chapter structure + public syllabus/board-pattern references only; no
# copied board/FB/YouTube/book questions). Subjects: math, higher_math,
# science, physics, chemistry, biology, bangla, english, ict, bgs, islam,
# history, civics, geography, economics, accounting, finance, business,
# agriculture, home_science. Formats: mcq (quiz/practice), short,
# broad (board-style creative for class 9-10), homework.
_C610_NS = uuid.UUID("6ba7b810-9dad-11d1-80b4-00c04fd430c8")
_c610_cache: list[dict] | None = None


def _load_class6_10_bank() -> list[dict]:
    global _c610_cache
    if _c610_cache is None:
        path = _os.path.join(_os.path.dirname(__file__), "data", "class6_10_qbank.json")
        with open(path, encoding="utf-8") as fh:
            _c610_cache = _json.load(fh)
    return _c610_cache


async def ensure_class6_10_qbank(db: AsyncSession) -> int:
    """Idempotently seed class 6-10 bank; returns rows inserted this call."""
    await apply_question_corrections(db)
    if "class6-10-qbank" in _seeded:
        return 0
    existing = (
        await db.execute(select(Question.id).where(Question.origin == "class6-10-qbank").limit(1))
    ).scalar_one_or_none()
    if existing:
        _seeded.add("class6-10-qbank")
        return 0
    rows = _load_class6_10_bank()
    q_values, k_values = [], []
    for r in rows:
        qid = uuid.uuid5(_C610_NS, "c610:" + r["id"])
        is_mcq = r["format"] == "mcq"
        # Non-MCQ (short/broad/homework) are written work served by
        # /written-questions as type=broad, distinguished by
        # rubric.format; practice quiz pool stays MCQ-only in effect.
        qtype = "mcq" if is_mcq else "broad"
        expl = r["answer"] + ("\n" + r["explanation"] if r.get("explanation") else "")
        q_values.append(
            {
                "id": qid,
                "type": qtype,
                "concept_id": (r["subject"] + ":" + r["chapter"])[:64],
                "difficulty": _LEVEL_DIFF.get(r["level"], 0.5),
                "language": r.get("language", "bn"),
                "stem": {"text": r["question"]},
                "options": [
                    {"id": f"opt_{j}", "text": t} for j, t in enumerate(r["options"] or [])
                ],
                "rubric": {
                    "subject": r["subject"],
                    "level": r["level"],
                    "board": bool(r["board"]),
                    "chapter": r["chapter"],
                    "format": r["format"],
                    "class_level": r["class_level"],
                    "source_id": r["id"],
                    "origin_kind": "original-nctb-syllabus",
                },
                "explanation": {"text": expl},
                "source_chunk_ids": [],
                "origin": "class6-10-qbank",
                "review_status": "approved",
                "pool": "practice",
            }
        )
        k_values.append(
            {
                "id": uuid.uuid5(_C610_NS, "c610:" + r["id"] + ":key"),
                "question_id": qid,
                "correct_option_id": (f"opt_{r['correct_index']}" if is_mcq else None),
                "correct_text": None if is_mcq else r["answer"],
                "accepted_answers": [r["answer"]] if not is_mcq else [],
                "grading_rules": {},
                "explanation": {"text": expl},
            }
        )
    for i in range(0, len(q_values), 500):
        await db.execute(
            pg_insert(Question)
            .values(q_values[i : i + 500])
            .on_conflict_do_nothing(index_elements=["id"])
        )
    for i in range(0, len(k_values), 500):
        await db.execute(
            pg_insert(QuestionKey)
            .values(k_values[i : i + 500])
            .on_conflict_do_nothing(index_elements=["question_id"])
        )
    await db.flush()
    _seeded.add("class6-10-qbank")
    return len(q_values)


# --- Open NCTB datasets (segregated by origin + license) ----------------
# NCTBench (CC BY 4.0, 9,106 short, class 6-9 science/ict) and BEnQA
# (CC BY-SA 4.0 per paper, 2,087 board MCQ, class 8/10) are approved for
# the practice pool. SOMAJGYAAN (198 MCQ) and BLUCK (27 MCQ) are imported
# as review_status="pending" ONLY: their license chains have gaps
# (SOMAJGYAAN CDLA asserted on the Kaggle copy only, guide provenance;
# BLUCK CC BY-SA in the paper only, job-exam provenance), so builder and
# written-questions (both approved-only) must never serve them until the
# license/provenance gaps are resolved and they are explicitly approved.
# Each bank stays in its own data file/origin so ShareAlike pools remain
# segregated and attributable; rubric carries license/attribution/
# source_url per item. Adaptation: NCTBench evidence-sentence
# explanations longer than 300 chars were truncated (56 items, answer
# kept intact); 1 duplicate BEnQA stem was dropped at integration.
_OPEN_BANKS = {
    "nctbench": (
        (
            "nctbench_qbank_1.json",
            "nctbench_qbank_2.json",
            "nctbench_qbank_3.json",
            "nctbench_qbank_4.json",
        ),
        "nctbench-qbank",
        uuid.UUID("a9110765-3835-4316-abf4-b4e6238dc8c1"),
        "approved",
    ),
    "benqa": (
        "benqa_qbank.json",
        "benqa-qbank",
        uuid.UUID("35017c58-b4f1-4d41-bf85-7c0dc5d0931d"),
        "approved",
    ),
    "somajgyaan": (
        "somajgyaan_qbank.json",
        "somajgyaan-qbank",
        uuid.UUID("281458f3-5c42-46cd-9bab-bafe40e37223"),
        "pending",
    ),
    "bluck": (
        "bluck_qbank.json",
        "bluck-qbank",
        uuid.UUID("2130a043-5fc3-49cc-b24e-59ef5ece42fd"),
        "pending",
    ),
}
_open_cache: dict[str, list[dict]] = {}


def _load_open_bank(key: str) -> list[dict]:
    if key not in _open_cache:
        # A bank file may be split into part files (NCTBench: 4 parts,
        # one logical bank) to stay under push/deploy file-size limits.
        names = _OPEN_BANKS[key][0]
        rows: list[dict] = []
        for name in names if isinstance(names, tuple) else (names,):
            path = _os.path.join(_os.path.dirname(__file__), "data", name)
            with open(path, encoding="utf-8") as fh:
                rows.extend(_json.load(fh))
        _open_cache[key] = rows
    return _open_cache[key]


async def ensure_open_qbank(db: AsyncSession, key: str) -> int:
    """Idempotently seed one open-dataset bank; returns rows inserted."""
    _fname, origin, ns, review_status = _OPEN_BANKS[key]
    if origin in _seeded:
        return 0
    existing = (
        await db.execute(select(Question.id).where(Question.origin == origin).limit(1))
    ).scalar_one_or_none()
    if existing:
        _seeded.add(origin)
        return 0
    rows = _load_open_bank(key)
    q_values, k_values = [], []
    for r in rows:
        qid = uuid.uuid5(ns, f"{key}:" + r["id"])
        is_mcq = r["format"] == "mcq"
        # Same mapping as class6-10: MCQ -> practice quiz; short ->
        # type=broad served by /written-questions, rubric.format="short".
        expl = r["answer"]
        extra = (r.get("explanation") or "").strip()
        if extra and extra not in expl and not extra.startswith("সঠিক উত্তর"):
            expl = expl + "\n" + extra
        q_values.append(
            {
                "id": qid,
                "type": "mcq" if is_mcq else "broad",
                "concept_id": (r["subject"] + ":" + r["chapter"])[:64],
                "difficulty": _LEVEL_DIFF.get(r["level"], 0.5),
                "language": r.get("language", "bn"),
                "stem": {"text": r["question"]},
                "options": [
                    {"id": f"opt_{j}", "text": t} for j, t in enumerate(r["options"] or [])
                ],
                "rubric": {
                    "subject": r["subject"],
                    "level": r["level"],
                    "board": bool(r["board"]),
                    "chapter": r["chapter"],
                    "format": r["format"],
                    "class_level": r["class_level"],
                    "source_id": r["id"],
                    "origin_kind": f"open-dataset:{key}",
                    "source_dataset": r.get("source_dataset"),
                    "license": r.get("license"),
                    "attribution": r.get("attribution"),
                    "source_url": r.get("source_url"),
                },
                "explanation": {"text": expl},
                "source_chunk_ids": [],
                "origin": origin,
                "review_status": review_status,
                "pool": "practice",
            }
        )
        k_values.append(
            {
                "id": uuid.uuid5(ns, f"{key}:" + r["id"] + ":key"),
                "question_id": qid,
                "correct_option_id": (f"opt_{r['correct_index']}" if is_mcq else None),
                "correct_text": None if is_mcq else r["answer"],
                "accepted_answers": [r["answer"]] if not is_mcq else [],
                "grading_rules": {},
                "explanation": {"text": expl},
            }
        )
    for i in range(0, len(q_values), 500):
        await db.execute(
            pg_insert(Question)
            .values(q_values[i : i + 500])
            .on_conflict_do_nothing(index_elements=["id"])
        )
    for i in range(0, len(k_values), 500):
        await db.execute(
            pg_insert(QuestionKey)
            .values(k_values[i : i + 500])
            .on_conflict_do_nothing(index_elements=["question_id"])
        )
    await db.flush()
    _seeded.add(origin)
    return len(q_values)


async def ensure_open_qbanks(db: AsyncSession) -> int:
    """Seed all open-dataset banks (approved + pending-segregated)."""
    total = 0
    for key in _OPEN_BANKS:
        total += await ensure_open_qbank(db, key)
    return total


# --- HSC / admission original bank (Class 11, 12, 13=Admission) ----------
# The secure quiz builder only reads the DB Question table, but HSC
# questions lived only in core/hsc/data/shards/*.json -- so Class 11/12
# practice quizzes returned total_items=0 and Class 13 (no class filter
# values) silently fell back to SSC subject questions. Seed the shard
# questions into the practice pool with rubric.class_level 11/12/13 so
# the builder's subject+class ladder serves real HSC/admission items.
# MCQ -> quiz; short_answer -> written short; creative_part -> written
# CQ (type=broad, rubric.format distinguishes, same as other banks).
_HSC_NS = uuid.UUID("3f8a2c1e-9b4d-4e7a-a1c2-5d6e7f8091a2")


async def ensure_hsc_qbank(db: AsyncSession) -> int:
    """Idempotently seed HSC/admission shard questions; rows inserted."""
    if "hsc-qbank" in _seeded:
        return 0
    existing = (
        await db.execute(select(Question.id).where(Question.origin == "hsc-qbank").limit(1))
    ).scalar_one_or_none()
    if existing:
        _seeded.add("hsc-qbank")
        return 0
    from core.hsc.router import load_hsc

    rows = load_hsc().get("questions", [])
    q_values, k_values = [], []
    seen_ids: set[str] = set()
    for r in rows:
        rid = str(r.get("id") or "")
        if not rid or rid in seen_ids:
            continue
        seen_ids.add(rid)
        fmt = str(r.get("format") or "")
        is_mcq = fmt == "mcq"
        if fmt not in ("mcq", "short_answer", "creative_part"):
            continue
        answer = str(r.get("answer") or r.get("model_answer") or "")
        expl = str(r.get("explanation") or answer)
        if answer and answer not in expl:
            expl = answer + "\n" + expl
        qid = uuid.uuid5(_HSC_NS, "hsc:" + rid)
        subject = str(r.get("subject") or "")
        q_values.append(
            {
                "id": qid,
                "type": "mcq" if is_mcq else "broad",
                "concept_id": (subject + ":" + str(r.get("chapter") or ""))[:64],
                "difficulty": _LEVEL_DIFF.get(str(r.get("level") or ""), 0.5),
                "language": "bn" if subject == "bangla" else "en",
                "stem": {"text": str(r.get("question") or "")},
                "options": [
                    {"id": f"opt_{j}", "text": t} for j, t in enumerate(r.get("options") or [])
                ],
                "rubric": {
                    "subject": subject,
                    "level": r.get("level"),
                    "board": bool(r.get("board")),
                    "chapter": r.get("chapter"),
                    "topic": r.get("topic"),
                    "format": "short" if fmt == "short_answer" else fmt,
                    "class_level": str(r.get("class_level")),
                    "source_id": rid,
                    "origin_kind": "hsc-original",
                    "provenance": r.get("provenance"),
                },
                "explanation": {"text": expl},
                "source_chunk_ids": [],
                "origin": "hsc-qbank",
                "review_status": "approved",
                "pool": "practice",
            }
        )
        correct = r.get("correct_index")
        k_values.append(
            {
                "id": uuid.uuid5(_HSC_NS, "hsc:" + rid + ":key"),
                "question_id": qid,
                "correct_option_id": (
                    f"opt_{correct}" if is_mcq and isinstance(correct, int) else None
                ),
                "correct_text": None if is_mcq else answer,
                "accepted_answers": [answer] if not is_mcq and answer else [],
                "grading_rules": {},
                "explanation": {"text": expl},
            }
        )
    for i in range(0, len(q_values), 500):
        await db.execute(
            pg_insert(Question)
            .values(q_values[i : i + 500])
            .on_conflict_do_nothing(index_elements=["id"])
        )
    for i in range(0, len(k_values), 500):
        await db.execute(
            pg_insert(QuestionKey)
            .values(k_values[i : i + 500])
            .on_conflict_do_nothing(index_elements=["question_id"])
        )
    await db.flush()
    _seeded.add("hsc-qbank")
    return len(q_values)
