"""Costs are bound to entities; a scope may hold a monthly spending projection

Revision ID: a0008_cost_entities
Revises: a0007_studio_kind
Create Date: 2026-12-15 10:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a0008_cost_entities"
down_revision: str | Sequence[str] | None = "a0007_studio_kind"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("cost_items") as batch:
        batch.add_column(sa.Column("entities", sa.JSON(), nullable=False, server_default="[]"))
    with op.batch_alter_table("cost_scopes") as batch:
        batch.add_column(sa.Column("projection", sa.JSON(), nullable=False, server_default="{}"))


def downgrade() -> None:
    with op.batch_alter_table("cost_scopes") as batch:
        batch.drop_column("projection")
    with op.batch_alter_table("cost_items") as batch:
        batch.drop_column("entities")
