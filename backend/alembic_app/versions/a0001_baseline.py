"""app.db tables that predate Alembic (created only when missing)

Revision ID: a0001_baseline
Revises:
"""

from __future__ import annotations

import sqlalchemy as sa

from alembic import op

revision = "a0001_baseline"
down_revision = None
branch_labels = None
depends_on = None


def _ts(name: str) -> sa.Column:
    return sa.Column(name, sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)


def upgrade() -> None:
    have = set(sa.inspect(op.get_bind()).get_table_names())
    if "known_projects" not in have:
        op.create_table(
            "known_projects",
            sa.Column("uuid", sa.String(36), primary_key=True),
            sa.Column("name", sa.String(128), nullable=False),
            sa.Column("path", sa.Text(), nullable=False, unique=True),
            _ts("last_opened"),
        )
    if "launchers" not in have:
        op.create_table(
            "launchers",
            sa.Column("id", sa.Uuid(), primary_key=True),
            sa.Column("extension", sa.String(32), nullable=False, index=True),
            sa.Column("label", sa.String(128), nullable=False),
            sa.Column("executable_path", sa.Text(), nullable=False),
            sa.Column("args_template", sa.Text(), nullable=False),
            sa.Column("is_default", sa.Boolean(), nullable=False),
            _ts("created_at"),
            _ts("updated_at"),
        )
    if "ui_prefs" not in have:
        op.create_table(
            "ui_prefs",
            sa.Column("key", sa.String(128), primary_key=True),
            sa.Column("value_json", sa.JSON(), nullable=False),
            _ts("updated_at"),
        )
    if "user_project_index" not in have:
        op.create_table(
            "user_project_index",
            sa.Column("username", sa.String(64), primary_key=True),
            sa.Column("project_uuid", sa.String(36), primary_key=True, index=True),
            sa.Column("project_name", sa.String(128), nullable=False),
            _ts("updated_at"),
        )


def downgrade() -> None:
    # These tables held user data before Alembic managed them: never drop them.
    pass
