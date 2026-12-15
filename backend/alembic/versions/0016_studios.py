"""Studios replace companies inside a project

A project's studios are the global studios (app.db) linked to it; `studios` here keeps a copy of
their name, kind and colour plus what belongs to the project: departments, members, comments,
client shares, milestones and activation periods. Company data is not migrated (wiped).

Revision ID: 0016_studios
Revises: 0015_roles_without_rank
Create Date: 2026-12-11 15:00:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0016_studios"
down_revision: str | Sequence[str] | None = "0015_roles_without_rank"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _ts() -> list[sa.Column[sa.DateTime]]:
    return [
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    ]


def _fk(table: str, ondelete: str = "CASCADE") -> sa.ForeignKey:
    return sa.ForeignKey(f"{table}.id", ondelete=ondelete)


# Tables that point at the parent ("companies" or "studios"), in creation order.
_CHILDREN = ("{e}_departments", "{e}_comments", "{e}_members", "task_shares", "version_shares")


def _create(e: str, parent: str) -> None:
    """Create the parent table and its children, `e` being "company" or "studio".

    The children of the other kind (same table names for the shares) must be gone already.
    """
    col = f"{e}_id"
    if e == "studio":
        op.create_table(
            parent,
            sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
            sa.Column("name", sa.String(length=128), nullable=False),
            sa.Column("kind", sa.String(length=16), server_default="internal", nullable=False),
            sa.Column("color", sa.String(length=32), server_default="--series-1", nullable=False),
            *_ts(),
        )
    else:
        op.create_table(
            parent,
            sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
            sa.Column("name", sa.String(length=128), nullable=False, unique=True),
            sa.Column("short_code", sa.String(length=16), nullable=False, unique=True),
            sa.Column("kind", sa.String(length=16), nullable=False),
            sa.Column("color", sa.String(length=32), nullable=False),
            sa.Column("notes", sa.Text(), nullable=False),
            sa.Column("logo_file", sa.String(length=255), nullable=True),
            *_ts(),
        )
    op.create_table(
        f"{e}_departments",
        sa.Column(col, sa.Uuid(), _fk(parent), primary_key=True, nullable=False),
        sa.Column("department_id", sa.Uuid(), _fk("departments"), primary_key=True),
    )
    op.create_index(f"ix_{e}_departments_{col}", f"{e}_departments", [col])
    op.create_index(f"ix_{e}_departments_department_id", f"{e}_departments", ["department_id"])
    op.create_table(
        f"{e}_comments",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column(col, sa.Uuid(), _fk(parent), nullable=False),
        sa.Column("author_id", sa.Uuid(), _fk("users", "SET NULL"), nullable=True),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index(f"ix_{e}_comments_{col}", f"{e}_comments", [col])
    op.create_table(
        f"{e}_members",
        sa.Column(col, sa.Uuid(), _fk(parent), primary_key=True, nullable=False),
        sa.Column("user_id", sa.Uuid(), _fk("users"), primary_key=True, nullable=False),
        sa.UniqueConstraint(col, "user_id", name=f"uq_{e}_member"),
    )
    op.create_index(f"ix_{e}_members_user_id", f"{e}_members", ["user_id"])
    for table, owner, owner_table in (
        ("task_shares", "task_id", "tasks"),
        ("version_shares", "version_id", "product_versions"),
    ):
        op.create_table(
            table,
            sa.Column(owner, sa.Uuid(), _fk(owner_table), primary_key=True, nullable=False),
            sa.Column(col, sa.Uuid(), _fk(parent), primary_key=True, nullable=False),
            sa.Column("shared_by", sa.Uuid(), _fk("users", "SET NULL"), nullable=True),
            sa.Column(
                "shared_at",
                sa.DateTime(timezone=True),
                server_default=sa.text("CURRENT_TIMESTAMP"),
                nullable=False,
            ),
        )
        op.create_index(f"ix_{table}_{col}", table, [col])
        op.create_index(f"ix_{table}_{owner}", table, [owner])


def _drop_children(e: str) -> None:
    for name in reversed(_CHILDREN):
        op.drop_table(name.format(e=e))


def _retarget(old: str, new: str, old_parent: str, new_parent: str) -> None:
    """Point users, milestones and activation periods at the other parent table.

    Rows aimed at the old parent are deleted (their target no longer exists); the rest keep
    every value. SQLite cannot change a CHECK constraint in place, so both scheduling tables
    are rebuilt with copy and rename.
    """
    old_col, new_col = f"{old}_id", f"{new}_id"
    with op.batch_alter_table("users") as batch:
        batch.drop_constraint(f"fk_users_{old_col}", type_="foreignkey")
        batch.drop_index(f"ix_users_{old_col}")
        batch.drop_column(old_col)
    with op.batch_alter_table("users") as batch:
        batch.add_column(sa.Column(new_col, sa.Uuid(), nullable=True))
        batch.create_foreign_key(
            f"fk_users_{new_col}", new_parent, [new_col], ["id"], ondelete="SET NULL"
        )
        batch.create_index(f"ix_users_{new_col}", [new_col])

    shared = ["id", "start_date", "end_date", "note", "created_by", "created_at", "updated_at"]
    op.execute(f"DELETE FROM activation_periods WHERE {old_col} IS NOT NULL")
    op.rename_table("activation_periods", "activation_periods_old")
    for col in ("department_id", old_col, "user_id"):
        op.drop_index(f"ix_activation_periods_{col}", table_name="activation_periods_old")
    op.create_table(
        "activation_periods",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("department_id", sa.Uuid(), _fk("departments"), nullable=True),
        sa.Column(new_col, sa.Uuid(), _fk(new_parent), nullable=True),
        sa.Column("user_id", sa.Uuid(), _fk("users"), nullable=True),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("note", sa.String(length=256), server_default="", nullable=False),
        sa.Column("created_by", sa.Uuid(), _fk("users", "SET NULL"), nullable=True),
        *_ts(),
        sa.CheckConstraint("start_date <= end_date", name="ck_activation_dates"),
        sa.CheckConstraint(
            "(CASE WHEN department_id IS NULL THEN 0 ELSE 1 END)"
            f" + (CASE WHEN {new_col} IS NULL THEN 0 ELSE 1 END)"
            " + (CASE WHEN user_id IS NULL THEN 0 ELSE 1 END) = 1",
            name="ck_activation_single_target",
        ),
    )
    cols = ", ".join(["department_id", "user_id", *shared])
    op.execute(f"INSERT INTO activation_periods ({cols}) SELECT {cols} FROM activation_periods_old")
    op.drop_table("activation_periods_old")
    for col in ("department_id", new_col, "user_id"):
        op.create_index(f"ix_activation_periods_{col}", "activation_periods", [col])

    op.execute(f"DELETE FROM milestones WHERE {old_col} IS NOT NULL")
    op.rename_table("milestones", "milestones_old")
    for col in ("date", "department_id", "user_id", "entity_id", "task_id", old_col):
        op.drop_index(f"ix_milestones_{col}", table_name="milestones_old")
    op.create_table(
        "milestones",
        sa.Column("id", sa.Uuid(), primary_key=True, nullable=False),
        sa.Column("name", sa.String(length=128), nullable=False),
        sa.Column("date", sa.Date(), nullable=False),
        sa.Column("kind", sa.String(length=16), server_default="milestone", nullable=False),
        sa.Column("department_id", sa.Uuid(), _fk("departments"), nullable=True),
        sa.Column("user_id", sa.Uuid(), _fk("users"), nullable=True),
        sa.Column("entity_id", sa.Uuid(), _fk("entities"), nullable=True),
        sa.Column("task_id", sa.Uuid(), _fk("tasks"), nullable=True),
        sa.Column(new_col, sa.Uuid(), _fk(new_parent), nullable=True),
        sa.Column("note", sa.Text(), server_default="", nullable=False),
        sa.Column("status", sa.String(length=8), server_default="open", nullable=False),
        sa.Column("client_visible", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("created_by", sa.Uuid(), _fk("users", "SET NULL"), nullable=True),
        *_ts(),
        sa.CheckConstraint("kind IN ('deliver', 'milestone')", name="ck_milestone_kind"),
        sa.CheckConstraint("status IN ('open', 'done')", name="ck_milestone_status"),
        sa.CheckConstraint(
            "(CASE WHEN department_id IS NULL THEN 0 ELSE 1 END)"
            " + (CASE WHEN user_id IS NULL THEN 0 ELSE 1 END)"
            " + (CASE WHEN entity_id IS NULL THEN 0 ELSE 1 END)"
            " + (CASE WHEN task_id IS NULL THEN 0 ELSE 1 END)"
            f" + (CASE WHEN {new_col} IS NULL THEN 0 ELSE 1 END) <= 1",
            name="ck_milestone_single_target",
        ),
    )
    cols = ", ".join(
        [
            *("id", "name", "date", "kind", "department_id", "user_id", "entity_id", "task_id"),
            *("note", "status", "client_visible", "created_by", "created_at", "updated_at"),
        ]
    )
    op.execute(f"INSERT INTO milestones ({cols}) SELECT {cols} FROM milestones_old")
    op.drop_table("milestones_old")
    for col in ("date", "department_id", "user_id", "entity_id", "task_id", new_col):
        op.create_index(f"ix_milestones_{col}", "milestones", [col])


def upgrade() -> None:
    _drop_children("company")
    _create("studio", "studios")
    _retarget("company", "studio", "companies", "studios")
    op.drop_table("companies")
    # The "same company" scope is now "same studio".
    op.execute("UPDATE role_permissions SET scope = 'studio' WHERE scope = 'company'")


def downgrade() -> None:
    op.execute("UPDATE role_permissions SET scope = 'company' WHERE scope = 'studio'")
    # Shares and scheduling tables are rebuilt against companies (empty again).
    _drop_children("studio")
    _create("company", "companies")
    _retarget("studio", "company", "studios", "companies")
    op.drop_table("studios")
