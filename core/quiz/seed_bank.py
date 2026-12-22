"""Curated practice seed bank.

Production Neon was migrated but never seeded, so practice attempts
returned total_items=0 in both languages. This idempotent seed fills
the bank only when no approved practice question exists; deterministic
UUIDs + ON CONFLICT DO NOTHING make concurrent first-starts safe.
Assessed pool is untouched (pool='practice').
"""
from __future__ import annotations

import uuid

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.ext.asyncio import AsyncSession

from core.quiz.models import Question, QuestionKey

_NS = uuid.UUID("7c9e6679-7425-40de-944b-e07fc1f90ae7")

# (concept, language, stem, options, correct_index, explanation)
_BANK: list[tuple[str, str, str, list[str], int, str]] = [
    ("trigonometry", "bn", "tan(3A) = √3 হলে A = কত?", ["45°", "30°", "20°", "15°"], 2, "tan 60° = √3, তাই 3A = 60°, A = 20°।"),
    ("sets", "bn", "A = {1, 2} হলে A-এর উপসেট কয়টি?", ["2", "3", "4", "5"], 2, "উপসেট সংখ্যা 2^n = 2^2 = 4।"),
    ("pattern", "bn", "1 + 3 + 5 + … + 27 = কত?", ["169", "196", "225", "144"], 1, "14টি বিজোড় সংখ্যার যোগফল = 14² = 196।"),
    ("profit-loss", "bn", "500 টাকায় কিনে 600 টাকায় বিক্রি করলে লাভ কত?", ["50 টাকা", "100 টাকা", "150 টাকা", "600 টাকা"], 1, "লাভ = 600 − 500 = 100 টাকা।"),
    ("cell", "bn", "কোষের শক্তিঘর কোনটি?", ["নিউক্লিয়াস", "মাইটোকন্ড্রিয়া", "রাইবোসোম", "গলজি বস্তু"], 1, "মাইটোকন্ড্রিয়ায় শক্তি উৎপন্ন হয়।"),
    ("photosynthesis", "bn", "সালোকসংশ্লেষণে কোন গ্যাস নির্গত হয়?", ["কার্বন ডাই-অক্সাইড", "নাইট্রোজেন", "অক্সিজেন", "হাইড্রোজেন"], 2, "সালোকসংশ্লেষণে অক্সিজেন নির্গত হয়।"),
    ("grammar", "bn", "কোনটি বিশেষ্য পদ?", ["দ্রুত", "বই", "খায়", "সুন্দর"], 1, "বই একটি বস্তুর নাম, তাই বিশেষ্য।"),
    ("algebra", "bn", "3x − 7 = 20 হলে x = কত?", ["7", "8", "9", "10"], 2, "3x = 27, তাই x = 9।"),
    ("fraction", "bn", "3/4 + 5/6 − 1/3 = কত?", ["1 1/4", "1 1/2", "3/4", "2"], 0, "সাধারণ হর 12: (9 + 10 − 4)/12 = 15/12 = 1 1/4।"),
    ("motion", "bn", "120 km পথ 3 ঘণ্টায় গেলে বেগ কত?", ["30 km/h", "40 km/h", "50 km/h", "60 km/h"], 1, "বেগ = 120/3 = 40 km/h।"),
    ("geometry", "bn", "ত্রিভুজের তিন কোণের সমষ্টি কত?", ["90°", "180°", "270°", "360°"], 1, "ত্রিভুজের কোণসমষ্টি 180°।"),
    ("number", "bn", "কোনটি মৌলিক সংখ্যা?", ["21", "27", "29", "33"], 2, "29-এর ভাজক শুধু 1 ও 29।"),
    ("trigonometry", "en", "If tan(3A) = √3, then A = ?", ["45°", "30°", "20°", "15°"], 2, "tan 60° = √3, so 3A = 60° and A = 20°."),
    ("sets", "en", "How many subsets does A = {1, 2} have?", ["2", "3", "4", "5"], 2, "Subsets = 2^n = 2^2 = 4."),
    ("pattern", "en", "1 + 3 + 5 + … + 27 = ?", ["169", "196", "225", "144"], 1, "Sum of first 14 odd numbers = 14² = 196."),
    ("profit-loss", "en", "Bought for 500 taka, sold for 600 taka. Profit?", ["50 taka", "100 taka", "150 taka", "600 taka"], 1, "Profit = 600 − 500 = 100 taka."),
    ("cell", "en", "Which organelle is the powerhouse of the cell?", ["Nucleus", "Mitochondria", "Ribosome", "Golgi body"], 1, "Mitochondria produce energy."),
    ("photosynthesis", "en", "Which gas is released in photosynthesis?", ["Carbon dioxide", "Nitrogen", "Oxygen", "Hydrogen"], 2, "Photosynthesis releases oxygen."),
    ("grammar", "en", "Which word is a noun?", ["quickly", "book", "eats", "beautiful"], 1, "Book names a thing, so it is a noun."),
    ("algebra", "en", "If 3x − 7 = 20, then x = ?", ["7", "8", "9", "10"], 2, "3x = 27, so x = 9."),
    ("fraction", "en", "3/4 + 5/6 − 1/3 = ?", ["1 1/4", "1 1/2", "3/4", "2"], 0, "Common denominator 12: (9 + 10 − 4)/12 = 15/12 = 1 1/4."),
    ("motion", "en", "120 km in 3 hours. Speed?", ["30 km/h", "40 km/h", "50 km/h", "60 km/h"], 1, "Speed = 120/3 = 40 km/h."),
    ("geometry", "en", "Sum of angles of a triangle?", ["90°", "180°", "270°", "360°"], 1, "Triangle angles sum to 180°."),
    ("number", "en", "Which is a prime number?", ["21", "27", "29", "33"], 2, "29 has only divisors 1 and 29."),
]


async def ensure_practice_seed(db: AsyncSession) -> int:
    """Insert seed bank if practice pool is empty. Returns rows present."""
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
        return 0
    for i, (concept, lang, stem, options, correct, expl) in enumerate(_BANK):
        qid = uuid.uuid5(_NS, f"practice-seed-{lang}-{i}")
        opts = [{"id": f"opt_{j}", "text": t} for j, t in enumerate(options)]
        await db.execute(
            pg_insert(Question)
            .values(
                id=qid, type="mcq", concept_id=concept, difficulty=0.5,
                language=lang, stem={"text": stem}, options=opts,
                rubric={}, explanation={"text": expl},
                source_chunk_ids=[], origin="curated-seed",
                review_status="approved", pool="practice",
            )
            .on_conflict_do_nothing(index_elements=["id"])
        )
        await db.execute(
            pg_insert(QuestionKey)
            .values(
                id=uuid.uuid5(_NS, f"practice-seed-key-{lang}-{i}"),
                question_id=qid, correct_option_id=f"opt_{correct}",
                accepted_answers=[], grading_rules={},
                explanation={"text": expl},
            )
            .on_conflict_do_nothing(index_elements=["question_id"])
        )
    await db.flush()
    return len(_BANK)
