"""API routes for curriculum module: textbooks, chapters, and educational concepts."""

from __future__ import annotations

import uuid
from typing import Annotated, Any, cast

from fastapi import APIRouter, Depends, HTTPException, Query, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from core.auth.dependencies import get_current_user
from core.auth.models import User
from core.common.database import get_db_session
from core.curriculum.models import Book, Chapter, Chunk
from core.curriculum.schemas import (
    BookListResponse,
    BookSummary,
    ChapterDetailResponse,
    ChapterListResponse,
    ChapterSummary,
    ConceptSummary,
)

router = APIRouter(prefix="", tags=["Curriculum"])


@router.get("/books", response_model=BookListResponse)
async def list_books(
    class_level: int | None = Query(default=None, description="Class level filter (e.g. 6, 7, 8)"),
    subject: str | None = Query(default=None, description="Subject filter (e.g. math, science)"),
    medium: str | None = Query(default=None, description="Medium of instruction ('bn', 'en')"),
    current_user: Annotated[User, Depends(get_current_user)] = None,  # type: ignore[assignment]
    db: Annotated[AsyncSession, Depends(get_db_session)] = cast(Any, None),
) -> BookListResponse:
    """Retrieve list of curriculum textbooks filtered by class, subject, and medium."""
    stmt = (
        select(Book, func.count(Chapter.id).label("chapters_count"))
        .outerjoin(Chapter, Chapter.book_id == Book.id)
        .group_by(Book.id)
        .order_by(Book.class_level.asc(), Book.subject.asc())
    )

    if class_level is not None:
        stmt = stmt.where(Book.class_level == class_level)
    if subject is not None:
        stmt = stmt.where(Book.subject == subject.lower())
    if medium is not None:
        stmt = stmt.where(Book.medium == medium.lower())

    result = await db.execute(stmt)
    rows = result.fetchall()

    items = [
        BookSummary(
            id=book.id,
            title=book.title,
            class_level=book.class_level,
            subject=book.subject,
            medium=book.medium,
            edition=book.edition,
            chapters_count=count,
        )
        for book, count in rows
    ]

    return BookListResponse(items=items, total=len(items))


@router.get("/books/{book_id}", response_model=BookSummary)
async def get_book(
    book_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)] = None,  # type: ignore[assignment]
    db: Annotated[AsyncSession, Depends(get_db_session)] = cast(Any, None),
) -> BookSummary:
    """Get metadata for a specific curriculum textbook."""
    stmt = (
        select(Book, func.count(Chapter.id).label("chapters_count"))
        .outerjoin(Chapter, Chapter.book_id == Book.id)
        .where(Book.id == book_id)
        .group_by(Book.id)
    )
    result = await db.execute(stmt)
    row = result.first()

    if not row:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "BOOK_NOT_FOUND", "message": "Textbook not found."},
        )

    book, count = row
    return BookSummary(
        id=book.id,
        title=book.title,
        class_level=book.class_level,
        subject=book.subject,
        medium=book.medium,
        edition=book.edition,
        chapters_count=count,
    )


@router.get("/books/{book_id}/chapters", response_model=ChapterListResponse)
async def get_book_chapters(
    book_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)] = None,  # type: ignore[assignment]
    db: Annotated[AsyncSession, Depends(get_db_session)] = cast(Any, None),
) -> ChapterListResponse:
    """Get ordered list of chapters for a given curriculum textbook."""
    # Ensure book exists
    stmt_book = select(Book.id).where(Book.id == book_id)
    res_book = await db.execute(stmt_book)
    if not res_book.scalar_one_or_none():
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "BOOK_NOT_FOUND", "message": "Textbook not found."},
        )

    stmt_ch = (
        select(Chapter)
        .where(Chapter.book_id == book_id)
        .order_by(Chapter.order_index.asc(), Chapter.number.asc())
    )
    res_ch = await db.execute(stmt_ch)
    chapters = res_ch.scalars().all()

    items = [
        ChapterSummary(
            id=ch.id,
            book_id=ch.book_id,
            number=ch.number,
            title=ch.title,
            printed_page_start=ch.printed_page_start,
            printed_page_end=ch.printed_page_end,
            order_index=ch.order_index,
        )
        for ch in chapters
    ]

    return ChapterListResponse(items=items, total=len(items))


@router.get("/chapters/{chapter_id}", response_model=ChapterDetailResponse)
async def get_chapter_detail(
    chapter_id: uuid.UUID,
    current_user: Annotated[User, Depends(get_current_user)] = None,  # type: ignore[assignment]
    db: Annotated[AsyncSession, Depends(get_db_session)] = cast(Any, None),
) -> ChapterDetailResponse:
    """Get chapter details including educational concepts and chunk counts."""
    stmt_ch = (
        select(Chapter)
        .options(selectinload(Chapter.book), selectinload(Chapter.concepts))
        .where(Chapter.id == chapter_id)
    )
    res_ch = await db.execute(stmt_ch)
    chapter = res_ch.scalar_one_or_none()

    if not chapter:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail={"code": "CHAPTER_NOT_FOUND", "message": "Chapter not found."},
        )

    # Count chunks in chapter
    stmt_chunk_count = select(func.count(Chunk.id)).where(Chunk.chapter_id == chapter_id)
    res_count = await db.execute(stmt_chunk_count)
    chunks_count = res_count.scalar_one() or 0

    concepts_list = [
        ConceptSummary(
            id=c.id,
            chapter_id=c.chapter_id,
            title=c.title,
            kind=c.kind,
        )
        for c in chapter.concepts
    ]

    return ChapterDetailResponse(
        id=chapter.id,
        book_id=chapter.book_id,
        book_title=chapter.book.title,
        number=chapter.number,
        title=chapter.title,
        printed_page_start=chapter.printed_page_start,
        printed_page_end=chapter.printed_page_end,
        order_index=chapter.order_index,
        concepts=concepts_list,
        chunks_count=chunks_count,
    )


_HSC_SUBJECT_NAMES = {
    "bangla": ("বাংলা", "Bangla"),
    "english": ("ইংরেজি", "English"),
    "ict": ("তথ্য ও যোগাযোগ প্রযুক্তি", "ICT"),
    "physics": ("পদার্থবিজ্ঞান", "Physics"),
    "chemistry": ("রসায়ন", "Chemistry"),
    "biology": ("জীববিজ্ঞান", "Biology"),
    "higher_math": ("উচ্চতর গণিত", "Higher Math"),
    "accounting": ("হিসাববিজ্ঞান", "Accounting"),
    "finance": ("ফিন্যান্স, ব্যাংকিং ও বিমা", "Finance, Banking & Insurance"),
    "business_org": ("ব্যবসায় সংগঠন ও ব্যবস্থাপনা", "Business Organisation & Management"),
    "economics": ("অর্থনীতি", "Economics"),
    "civics": ("পৌরনীতি ও সুশাসন", "Civics & Good Governance"),
    "logic": ("যুক্তিবিদ্যা", "Logic"),
    "sociology": ("সমাজবিজ্ঞান", "Sociology"),
    "gk": ("সাধারণ জ্ঞান", "General Knowledge"),
    "aptitude": ("বিশ্লেষণী দক্ষতা", "Analytical Aptitude"),
}
_HSC_STEM = {"physics", "chemistry", "biology", "higher_math", "ict"}


def _hsc_subjects(class_level: int, group: str) -> list[dict[str, Any]]:
    """HSC (11/12) and Admission (13) subjects from the HSC manifest.

    Class 11 = 1st-paper chapters, Class 12 = 2nd-paper chapters,
    Admission = both papers plus GK/aptitude. Previously the route
    capped class_level at 10, so 11/12/13 fell through to a frontend
    fallback that returned the identical SSC subject list for all.
    """
    from core.hsc.router import load_manifest

    papers = load_manifest().get("papers", {})
    group_key = {
        "science": "science",
        "commerce": "commerce",
        "business_studies": "commerce",
        "business": "commerce",
        "humanities": "arts",
        "arts": "arts",
    }.get((group or "general").lower())
    wanted_groups = ["compulsory"] + ([group_key] if group_key else ["science", "commerce", "arts"])
    by_subject: dict[str, list[str]] = {}
    for gname in wanted_groups:
        for paper, chapters in papers.get(gname, {}).items():
            slug, _, num = paper.rpartition("_")
            if not slug or num not in ("1", "2"):
                continue
            if class_level == 11 and num != "1":
                continue
            if class_level == 12 and num != "2":
                continue
            by_subject.setdefault(slug, []).extend(chapters)
    if class_level == 13:
        for slug in ("gk", "aptitude"):
            by_subject.setdefault(slug, [])
    out = []
    for slug, chapters in by_subject.items():
        name_bn, name_en = _HSC_SUBJECT_NAMES.get(
            slug, (slug.replace("_", " ").title(), slug.replace("_", " ").title())
        )
        out.append(
            {
                "slug": slug,
                "name_bn": name_bn,
                "name_en": name_en,
                "class_level": class_level,
                "group": group_key or "general",
                "total_chapters": len(chapters),
                "base_difficulty": 1.3 if slug in _HSC_STEM else 1.1,
                "is_stem": slug in _HSC_STEM,
                "recommended_min_weekly_minutes": 180 if slug in _HSC_STEM else 120,
                "chapters": [
                    {
                        "number": i + 1,
                        "title_bn": title,
                        "title_en": title,
                        "estimated_study_hours": 4.0,
                        "is_hard": False,
                    }
                    for i, title in enumerate(chapters)
                ],
            }
        )
    return out


@router.get("/curriculum/subjects")
async def get_curriculum_subjects(
    class_level: int = Query(
        default=8, ge=6, le=13, description="Class level (6-13, 13=Admission)"
    ),
    group: str = Query(
        default="general", description="Group (general, science, humanities, business_studies)"
    ),
) -> list[dict[str, Any]]:
    """Retrieve official NCTB subjects catalog with metadata for class and group."""
    if class_level >= 11:
        return _hsc_subjects(class_level, group)
    from core.curriculum.nctb_subjects import get_subjects_for_class_and_group

    subjects = get_subjects_for_class_and_group(class_level, group)
    return [
        {
            "slug": s.slug,
            "name_bn": s.name_bn,
            "name_en": s.name_en,
            "class_level": s.class_level,
            "group": s.group,
            "total_chapters": s.total_chapters,
            "base_difficulty": s.base_difficulty,
            "is_stem": s.is_stem,
            "recommended_min_weekly_minutes": s.recommended_min_weekly_minutes,
            "chapters": [
                {
                    "number": ch.number,
                    "title_bn": ch.title_bn,
                    "title_en": ch.title_en,
                    "estimated_study_hours": ch.estimated_study_hours,
                    "is_hard": ch.is_hard,
                }
                for ch in s.chapters
            ],
        }
        for s in subjects
    ]
