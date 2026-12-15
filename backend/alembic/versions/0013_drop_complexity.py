"""Drop task complexity (priority is the only rating)

Revision ID: 0013_drop_complexity
Revises: 0012_doc_notes
Create Date: 2026-12-11 09:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0013_drop_complexity"
down_revision: str | Sequence[str] | None = "0012_doc_notes"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("tasks") as batch:
        batch.drop_column("complexity_rating")
    with op.batch_alter_table("department_default_tasks") as batch:
        batch.drop_column("default_complexity")


def downgrade() -> None:
    with op.batch_alter_table("department_default_tasks") as batch:
        batch.add_column(sa.Column("default_complexity", sa.Integer(), nullable=True))
    with op.batch_alter_table("tasks") as batch:
        batch.add_column(sa.Column("complexity_rating", sa.Integer(), nullable=True))
