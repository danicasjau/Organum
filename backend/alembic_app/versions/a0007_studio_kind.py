"""Studios have a kind (internal, external, client): companies are folded into studios

Revision ID: a0007_studio_kind
Revises: a0006_roles_without_power
Create Date: 2026-12-11 15:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a0007_studio_kind"
down_revision: str | Sequence[str] | None = "a0006_roles_without_power"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    with op.batch_alter_table("studios") as batch:
        batch.add_column(
            sa.Column("kind", sa.String(16), nullable=False, server_default="internal")
        )
    # Grants that limited Cost Control to one company now name a studio.
    op.execute(
        "UPDATE permission_grants SET resource_type = 'cost_studio' "
        "WHERE resource_type = 'cost_company'"
    )


def downgrade() -> None:
    op.execute(
        "UPDATE permission_grants SET resource_type = 'cost_company' "
        "WHERE resource_type = 'cost_studio'"
    )
    with op.batch_alter_table("studios") as batch:
        batch.drop_column("kind")
