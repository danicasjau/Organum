"""companies: optional logo/avatar image

Revision ID: 0010_company_logo
Revises: 0009_styled_exports
Create Date: 2026-11-26 19:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0010_company_logo"
down_revision: str | Sequence[str] | None = "0009_styled_exports"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("companies") as batch:
        batch.add_column(sa.Column("logo_file", sa.String(length=255), nullable=True))


def downgrade() -> None:
    with op.batch_alter_table("companies") as batch:
        batch.drop_column("logo_file")
