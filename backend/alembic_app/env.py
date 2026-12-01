"""Alembic environment for data/app.db (project databases use ../alembic)."""

from __future__ import annotations

from sqlalchemy import create_engine, pool

from alembic import context
from app.models import app_db, cost, identity, social  # noqa: F401
from app.models.app_db import AppBase

url = (context.config.get_main_option("sqlalchemy.url") or "").replace("+aiosqlite", "")
engine = create_engine(url, poolclass=pool.NullPool)
with engine.connect() as conn:
    context.configure(connection=conn, target_metadata=AppBase.metadata, render_as_batch=True)
    with context.begin_transaction():
        context.run_migrations()
engine.dispose()
