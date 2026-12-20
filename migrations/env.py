import asyncio
import sys
from logging.config import fileConfig
from pathlib import Path

# Ensure project root is in sys.path for local alembic invocations
ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from alembic import context
from sqlalchemy import pool
from sqlalchemy.engine import Connection
from sqlalchemy.ext.asyncio import async_engine_from_config

import core.admin.models  # noqa: F401
import core.audit.models  # noqa: F401
import core.auth.models  # noqa: F401
import core.curriculum.models  # noqa: F401
import core.families.models  # noqa: F401
import core.planner.models  # noqa: F401
from core.common.config import settings
from core.common.database import Base

# Alembic Config object
config = context.config

# Interpret the config file for Python logging
if config.config_file_name is not None:
    fileConfig(config.config_file_name)

# Set database connection URL dynamically from settings
config.set_main_option("sqlalchemy.url", settings.DATABASE_URL)

target_metadata = Base.metadata


def run_migrations_offline() -> None:
    """Run migrations in 'offline' mode."""
    url = config.get_main_option("sqlalchemy.url")
    context.configure(
        url=url,
        target_metadata=target_metadata,
        literal_binds=True,
        dialect_opts={"paramstyle": "named"},
    )

    with context.begin_transaction():
        context.run_migrations()


def do_run_migrations(connection: Connection) -> None:
    # Revision ids in this repo exceed Alembic's default varchar(32)
    # version_num column; widen it before running migrations.
    from sqlalchemy import text

    exists = connection.execute(
        text(
            "SELECT character_maximum_length FROM information_schema.columns "
            "WHERE table_name='alembic_version' AND column_name='version_num'"
        )
    ).scalar()
    if exists is None:
        connection.execute(
            text(
                "CREATE TABLE alembic_version "
                "(version_num VARCHAR(128) NOT NULL PRIMARY KEY)"
            )
        )
        connection.commit()
    elif exists < 128:
        connection.execute(
            text(
                "ALTER TABLE alembic_version "
                "ALTER COLUMN version_num TYPE VARCHAR(128)"
            )
        )
        connection.commit()
    context.configure(connection=connection, target_metadata=target_metadata, transactional_ddl=False)

    with context.begin_transaction():
        context.run_migrations()
    connection.commit()
    rows = connection.execute(
        text(
            "SELECT current_database(), current_schema(), "
            "(SELECT count(*) FROM information_schema.tables "
            "WHERE table_schema='public')"
        )
    ).fetchone()
    print(f"[migrations] db={rows[0]} schema={rows[1]} public_tables={rows[2]}", flush=True)
    connection.commit()


async def run_async_migrations() -> None:
    """Run migrations in 'online' mode with async engine."""
    connectable = async_engine_from_config(
        config.get_section(config.config_ini_section, {}),
        prefix="sqlalchemy.",
        poolclass=pool.NullPool,
        connect_args={
            "statement_cache_size": 0,
            "prepared_statement_cache_size": 0,
        },
    )

    async with connectable.execution_options(isolation_level="AUTOCOMMIT").connect() as connection:
        await connection.run_sync(do_run_migrations)

    await connectable.dispose()


def run_migrations_online() -> None:
    """Run migrations in 'online' mode."""
    asyncio.run(run_async_migrations())


if context.is_offline_mode():
    run_migrations_offline()
else:
    run_migrations_online()
