"""Permissions without numeric levels: roles (built-in and custom) plus per-person overrides

Drops accounts.power, permission_grants.author_power, the power and minimum-level settings, and
the old "departments copied into new projects" list. Adds custom_roles.

Revision ID: a0006_roles_without_power
Revises: a0005_share_drawings
Create Date: 2026-12-11 12:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a0006_roles_without_power"
down_revision: str | Sequence[str] | None = "a0005_share_drawings"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "custom_roles",
        sa.Column("name", sa.String(64), primary_key=True),
        sa.Column("label", sa.String(128), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    with op.batch_alter_table("accounts") as batch:
        batch.drop_column("power")
    with op.batch_alter_table("permission_grants") as batch:
        batch.drop_column("author_power")
    op.execute(
        "DELETE FROM app_settings WHERE key = 'power.drag_dates' OR key LIKE 'perm\\_floors:%' "
        "ESCAPE '\\'"
    )
    op.drop_table("default_list_items")


def downgrade() -> None:
    op.create_table(
        "default_list_items",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("kind", sa.String(16), nullable=False),
        sa.Column("name", sa.String(128), nullable=False),
        sa.Column("sort_order", sa.Integer(), nullable=False),
    )
    with op.batch_alter_table("permission_grants") as batch:
        batch.add_column(
            sa.Column("author_power", sa.Integer(), nullable=False, server_default="0")
        )
    with op.batch_alter_table("accounts") as batch:
        batch.add_column(sa.Column("power", sa.Integer(), nullable=False, server_default="0"))
    op.drop_table("custom_roles")
