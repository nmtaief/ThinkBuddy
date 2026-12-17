"""Idempotent demo data seeder for judges (local or Neon branch DB only).

Usage:
    python scripts/seed_demo.py                 # seed demo users/profile/link
    python scripts/seed_demo.py --reset         # delete all demo users and their data
    python scripts/seed_demo.py --seed-llm-config
        # upsert ai_tutor_configs from DEEPSEEK_API_KEY or OPENROUTER_API_KEY env (never printed)
"""

from __future__ import annotations

import argparse
import asyncio
import os
import uuid

from sqlalchemy import delete, select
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


async def reset_demo_data() -> None:
    """Delete demo users and their owned rows (sessions, links, profiles, chats)."""
    from core.auth.models import Session as AuthSession

    async with async_session_factory() as db:
        demo_ids = (
            (
                await db.execute(
                    select(User.id).where(
                        (User.auth_provider == "demo") | (User.is_demo.is_(True))
                    )
                )
            )
            .scalars()
            .all()
        )
        if not demo_ids:
            print("No demo users found; nothing to reset.")
            return

        # Chat history first (FKs may restrict user deletion).
        try:
            from core.chat.models import ChatMessage, ChatSession

            demo_session_ids = select(ChatSession.id).where(ChatSession.student_id.in_(demo_ids))
            await db.execute(delete(ChatMessage).where(ChatMessage.session_id.in_(demo_session_ids)))
            await db.execute(delete(ChatSession).where(ChatSession.student_id.in_(demo_ids)))
        except Exception as exc:  # noqa: BLE001 - chat tables are optional for demo reset
            print(f"Chat cleanup skipped: {exc.__class__.__name__}")

        await db.execute(delete(AuthSession).where(AuthSession.user_id.in_(demo_ids)))
        await db.execute(
            delete(ParentStudentLink).where(
                (ParentStudentLink.parent_id.in_(demo_ids))
                | (ParentStudentLink.student_id.in_(demo_ids))
            )
        )
        await db.execute(delete(StudentProfile).where(StudentProfile.user_id.in_(demo_ids)))
        await db.execute(delete(User).where(User.id.in_(demo_ids)))
        await db.commit()
        print(f"Reset demo data: removed {len(demo_ids)} demo user(s).")


async def seed_llm_config() -> None:
    """Upsert the enabled ai_tutor_configs row from env keys (never printed/committed).

    Preference: DEEPSEEK_API_KEY (OpenAI-compatible api.deepseek.com) when set,
    otherwise OPENROUTER_API_KEY.
    """
    deepseek_key = (os.getenv("DEEPSEEK_API_KEY") or "").strip()
    openrouter_key = (os.getenv("OPENROUTER_API_KEY") or "").strip()
    if deepseek_key:
        provider = "deepseek"
        api_key = deepseek_key
        api_base = "https://api.deepseek.com/v1"
        primary = os.getenv("DEFAULT_LLM_MODEL") or "deepseek-chat"
        fallback = "deepseek-chat"
    elif openrouter_key:
        provider = "openrouter"
        api_key = openrouter_key
        api_base = "https://openrouter.ai/api/v1"
        primary = os.getenv("DEFAULT_LLM_MODEL") or "nvidia/nemotron-3.5-super-vl:free"
        fallback = "nvidia/nemotron-3.5-lightning:free"
    else:
        raise SystemExit(
            "Neither DEEPSEEK_API_KEY nor OPENROUTER_API_KEY is set. Put one in the "
            "local .env (never commit it), then re-run: "
            "python scripts/seed_demo.py --seed-llm-config"
        )
    from core.admin.models import AITutorConfig

    async with async_session_factory() as db:
        existing = (
            await db.execute(
                select(AITutorConfig).order_by(AITutorConfig.created_at.asc()).limit(1)
            )
        ).scalar_one_or_none()
        if existing:
            existing.llm_provider = provider
            existing.api_key = api_key
            existing.api_base = api_base
            existing.primary_model = primary
            existing.fallback_model = fallback
            existing.is_enabled = True
        else:
            db.add(
                AITutorConfig(
                    llm_provider=provider,
                    api_key=api_key,
                    api_base=api_base,
                    primary_model=primary,
                    fallback_model=fallback,
                    temperature=0.4,
                    is_enabled=True,
                )
            )
        await db.commit()
        print(f"Seeded ai_tutor_configs: provider={provider} primary_model={primary} (key hidden)")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Seed or reset judge demo data.")
    parser.add_argument("--reset", action="store_true", help="Delete all demo users and their data")
    parser.add_argument(
        "--seed-llm-config",
        action="store_true",
        help="Upsert ai_tutor_configs from OPENROUTER_API_KEY env var",
    )
    args = parser.parse_args()
    if args.reset:
        asyncio.run(reset_demo_data())
    elif args.seed_llm_config:
        asyncio.run(seed_llm_config())
    else:
        asyncio.run(seed_demo_data())
