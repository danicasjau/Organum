"""folder settings, entity visibility and cost-sensitive documents

Revision ID: 0011_visibility
Revises: 0010_company_logo
Create Date: 2026-12-01 12:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0011_visibility"
down_revision: str | Sequence[str] | None = "0010_company_logo"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Plain ADD COLUMN: SQLite batch mode would rebuild `entities` and fire its cascades.
    op.add_column(
        "entities",
        sa.Column("visibility", sa.String(16), server_default="inherit", nullable=False),
    )
    op.add_column(
        "entities",
        sa.Column("cost_sensitive", sa.Boolean(), server_default=sa.false(), nullable=False),
    )
    op.create_table(
        "folder_settings",
        sa.Column("rel_path", sa.Text(), primary_key=True),
        sa.Column("display_name", sa.String(128), nullable=False),
        sa.Column("color", sa.String(32), nullable=False),
        sa.Column("image_file", sa.String(255), nullable=True),
        sa.Column("visibility", sa.String(16), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
        sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )


def downgrade() -> None:
    op.drop_table("folder_settings")
    op.drop_column("entities", "cost_sensitive")
    op.drop_column("entities", "visibility")
