"""Folder and entity visibility, enforced inside the ORM.

Every request-bound project session carries the caller's hidden entities, and each SELECT on a
row that belongs to one is filtered. Lists, search, direct ids and relationship loads all go
through here, so an endpoint cannot forget the check. System sessions (reconcile, startup) have
no request state and see everything.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any
from uuid import UUID

from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import ORMExecuteState, Session, with_loader_criteria

from app.models.annotation import Annotation
from app.models.artifact import Artifact
from app.models.docnote import DocNote
from app.models.identity import Account
from app.models.project_db import (
    Entity,
    EntityDepartment,
    FileEntry,
    Product,
    ProductVersion,
    Task,
)
from app.models.schedule import Milestone
from app.models.tasks import (
    EntityLink,
    TaskComment,
    TaskDependency,
    TaskEvent,
    TaskReview,
    TimeLog,
)
from app.models.user import TaskAssignment
from app.models.visibility import FolderSetting
from app.services.identity_service import is_super, load_grants
from app.services.resolver import HIDDEN, Node, Subject, level_cap, resolve


def entity_chain(
    rel_path: str, entity_id: UUID, restricted: bool, folders: dict[str, bool]
) -> list[Node]:
    parts = rel_path.split("/")[:-1]
    paths = ["/".join(parts[: i + 1]) for i in range(len(parts))]
    return [Node("folder", p, folders.get(p, False)) for p in paths] + [
        Node("entity", str(entity_id), restricted)
    ]


async def load_entity_levels(
    db: AsyncSession,
    app_db: AsyncSession,
    project_uuid: str,
    account: Account,
    role: str,
    capabilities: set[str],
) -> tuple[dict[UUID, int], set[str]]:
    """Resolver level for every entity touched by a rule, plus the hidden folder paths."""
    if is_super(account.role):
        return {}, set()
    folders = {
        f.rel_path: f.visibility == "restricted"
        for f in (await db.execute(select(FolderSetting))).scalars().all()
    }
    grants = await load_grants(app_db, project_uuid)
    subject = Subject(str(account.id), role)
    cap = level_cap(capabilities)
    ruled = {(g.resource_type, g.resource_id) for g in grants}
    levels: dict[UUID, int] = {}
    rows = await db.execute(
        select(Entity.id, Entity.rel_path, Entity.visibility, Entity.cost_sensitive)
    )
    for eid, rel_path, visibility, cost_sensitive in rows.all():
        if cost_sensitive and "cost.view" not in capabilities:
            levels[eid] = HIDDEN
            continue
        chain = entity_chain(rel_path, eid, visibility == "restricted", folders)
        if any(n.restricted or (n.resource_type, n.resource_id) in ruled for n in chain):
            levels[eid] = resolve(subject, chain, grants, cap)
    hidden: set[str] = set()
    for path in set(folders) | {rid for rt, rid in ruled if rt == "folder"}:
        parts = path.split("/")
        chain = [
            Node("folder", p, folders.get(p, False))
            for p in ("/".join(parts[: i + 1]) for i in range(len(parts)))
        ]
        if resolve(subject, chain, grants, cap) == HIDDEN:
            hidden.add(path)
    return levels, hidden


def folder_hidden(path: str, hidden: set[str]) -> bool:
    return any(path == h or path.startswith(h + "/") for h in hidden)


def _criteria(hidden: set[UUID]) -> list[Any]:
    ids = list(hidden)
    # Core tables on purpose: these subqueries must not be filtered themselves.
    t, p, v = Task.__table__, Product.__table__, ProductVersion.__table__
    f = FileEntry.__table__
    tasks = select(t.c.id).where(t.c.entity_id.in_(ids))
    products = select(p.c.id).where(p.c.task_id.in_(tasks))
    versions = select(v.c.id).where(v.c.product_id.in_(products))
    files = select(f.c.id).where(f.c.product_version_id.in_(versions))
    out: list[Any] = [
        with_loader_criteria(Entity, Entity.id.not_in(ids)),
        with_loader_criteria(EntityDepartment, EntityDepartment.entity_id.not_in(ids)),
        with_loader_criteria(Task, Task.entity_id.not_in(ids)),
        with_loader_criteria(Product, Product.task_id.not_in(tasks)),
        with_loader_criteria(ProductVersion, ProductVersion.product_id.not_in(products)),
        with_loader_criteria(FileEntry, FileEntry.product_version_id.not_in(versions)),
        with_loader_criteria(Annotation, Annotation.file_id.not_in(files)),
        with_loader_criteria(DocNote, DocNote.file_id.not_in(files)),
        with_loader_criteria(Artifact, Artifact.file_id.not_in(files)),
        with_loader_criteria(
            EntityLink,
            EntityLink.source_entity_id.not_in(ids) & EntityLink.target_entity_id.not_in(ids),
        ),
        with_loader_criteria(
            TaskDependency,
            TaskDependency.task_id.not_in(tasks) & TaskDependency.upstream_task_id.not_in(tasks),
        ),
        with_loader_criteria(
            Milestone,
            (Milestone.entity_id.is_(None) | Milestone.entity_id.not_in(ids))
            & (Milestone.task_id.is_(None) | Milestone.task_id.not_in(tasks)),
        ),
    ]
    for model in (TaskComment, TaskEvent, TaskReview, TimeLog, TaskAssignment):
        out.append(with_loader_criteria(model, model.task_id.not_in(tasks)))
    return out


@event.listens_for(Session, "do_orm_execute")
def _filter_hidden(state: ORMExecuteState) -> None:
    if not state.is_select:
        return
    request_state = state.session.info.get("request_state")
    hidden = getattr(request_state, "hidden_entity_ids", None)
    if hidden:
        state.statement = state.statement.options(*_criteria(hidden))


@contextmanager
def unfiltered(db: AsyncSession) -> Iterator[None]:
    """Detach a session from the caller: for system work that must see every row."""
    info = db.sync_session.info
    state = info.pop("request_state", None)
    try:
        yield
    finally:
        if state is not None:
            info["request_state"] = state
