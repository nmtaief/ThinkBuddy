"""Idempotent demo data seeder for judges (local or Neon branch DB only)."""

from __future__ import annotations

import asyncio
import uuid

from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert as pg_insert

from core.auth.models import User
from core.common.database import async_session_factory
from core.families.models import ParentStudentLink, StudentProfile


async def seed_demo_data() -> None:
    async with async_session_factory() as db:
        # 1. Upsert demo-student
        stu_stmt = (
            pg_insert(User)
            .values(
                id=uuid.uuid4(),
                auth_provider="demo",
                auth_uid="demo-student",
                role="student",
                display_name="ডেমো শিক্ষার্থী (Tahmid)",
                email="demo-student@demo.thinkbuddy.local",
                locale="bn",
                status="active",
                has_parental_consent=True,
                class_level=8,
                medium="bn",
                exam_type="school",
                onboarding_completed=True,
                is_demo=True,
            )
            .on_conflict_do_update(
                index_elements=[User.auth_uid],
                set_={"is_demo": True, "onboarding_completed": True},
            )
            .returning(User.id)
        )
        stu_id = (await db.execute(stu_stmt)).scalar_one()

        # 2. Upsert demo-parent
        par_stmt = (
            pg_insert(User)
            .values(
                id=uuid.uuid4(),
                auth_provider="demo",
                auth_uid="demo-parent",
                role="parent",
                display_name="ডেমো অভিভাবক (Rahman)",
                email="demo-parent@demo.thinkbuddy.local",
                locale="bn",
                status="active",
                has_parental_consent=True,
                onboarding_completed=True,
                is_demo=True,
            )
            .on_conflict_do_update(
                index_elements=[User.auth_uid],
                set_={"is_demo": True, "onboarding_completed": True},
            )
            .returning(User.id)
        )
        par_id = (await db.execute(par_stmt)).scalar_one()

        # 3. Upsert StudentProfile
        prof_stmt = (
            pg_insert(StudentProfile)
            .values(
                user_id=stu_id,
                class_level=8,
                medium="bn",
                school="ঢাকা রেসিডেনসিয়াল মডেল কলেজ",
                optional_subject_ids=[],
                daily_minutes=60,
                time_zone="Asia/Dhaka",
                plan_version=1,
                available_days=["sat", "sun", "mon", "tue", "wed", "thu"],
            )
            .on_conflict_do_nothing(index_elements=[StudentProfile.user_id])
        )
        await db.execute(prof_stmt)

        # 4. Link demo-parent -> demo-student
        existing_link = (
            await db.execute(
                select(ParentStudentLink).where(
                    ParentStudentLink.parent_id == par_id,
                    ParentStudentLink.student_id == stu_id,
                )
            )
        ).scalar_one_or_none()
        if not existing_link:
            db.add(
                ParentStudentLink(
                    id=uuid.uuid4(),
                    parent_id=par_id,
                    student_id=stu_id,
                    status="active",
                )
            )

        await db.commit()
        print(f"Seeded demo-student={stu_id} and demo-parent={par_id}")


if __name__ == "__main__":
    asyncio.run(seed_demo_data())
