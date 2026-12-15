"""Review links: guests' drawings on comments, and comments imported into a task

Revision ID: a0005_share_drawings
Revises: a0004_social
Create Date: 2026-12-11 11:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a0005_share_drawings"
down_revision: str | Sequence[str] | None = "a0004_social"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("share_comments") as batch:
        batch.add_column(sa.Column("drawing", sa.JSON(), nullable=True))
        batch.add_column(sa.Column("imported_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("share_comments") as batch:
        batch.drop_column("imported_at")
        batch.drop_column("drawing")
