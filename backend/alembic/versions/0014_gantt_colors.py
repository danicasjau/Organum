"""Gantt colours: a pastel base colour per project and an optional one per task

Revision ID: 0014_gantt_colors
Revises: 0013_drop_complexity
Create Date: 2026-12-11 10:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0014_gantt_colors"
down_revision: str | Sequence[str] | None = "0013_drop_complexity"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("project_meta") as batch:
        batch.add_column(
            sa.Column("gantt_color", sa.String(16), nullable=False, server_default="white")
        )
    with op.batch_alter_table("tasks") as batch:
        batch.add_column(sa.Column("color", sa.String(16), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("tasks") as batch:
        batch.drop_column("color")
    with op.batch_alter_table("project_meta") as batch:
        batch.drop_column("gantt_color")
