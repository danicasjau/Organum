"""Roles have no numeric rank any more (lists follow the built-in order, then the label)

Revision ID: 0015_roles_without_rank
Revises: 0014_gantt_colors
Create Date: 2026-12-11 12:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0015_roles_without_rank"
down_revision: str | Sequence[str] | None = "0014_gantt_colors"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("roles") as batch:
        batch.drop_column("rank")


def downgrade() -> None:
    with op.batch_alter_table("roles") as batch:
        batch.add_column(sa.Column("rank", sa.Integer(), nullable=False, server_default="0"))
