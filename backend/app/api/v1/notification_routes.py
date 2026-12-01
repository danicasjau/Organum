"""Notifications (§8)."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Annotated, Any
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_app_db, get_project_registry
from app.core.errors import AppError, NotFoundError
from app.core.project_registry import ProjectRegistry
from app.core.security import AccountAuth, get_account_auth
from app.models.identity import Account
from app.models.project_db import Entity, Task
from app.models.social import Notification, NotificationPref, Watcher
from app.services import identity_service as ids
from app.services import notify

router = APIRouter(prefix="/notifications", tags=["notifications"])

Auth = Annotated[AccountAuth, Depends(get_account_auth)]
Db = Annotated[AsyncSession, Depends(get_app_db)]
Registry = Annotated[ProjectRegistry, Depends(get_project_registry)]


class ReadIn(BaseModel):
    ids: list[UUID] = []
    all: bool = False


class PrefIn(BaseModel):
    key: str
    enabled: bool


class WatchIn(BaseModel):
    enabled: bool


async def _visible(
    db: AsyncSession, registry: ProjectRegistry, auth: AccountAuth, rows: list[Notification]
) -> list[Notification]:
    """Re-check on read: access may have been removed after the notification was created."""
    from app.core.security import build_auth_context

    hidden: dict[str, set[str] | None] = {}
    out = []
    for n in rows:
        if n.project_uuid not in hidden:
            try:
                ctx = await build_auth_context(
                    db, registry, auth.account, auth.session, n.project_uuid
                )
                hidden[n.project_uuid] = {
                    str(e) for e, level in ctx.entity_levels.items() if level == 0
                }
            except AppError:
                hidden[n.project_uuid] = None
        blocked = hidden[n.project_uuid]
        if blocked is not None and n.entity_id not in blocked:
            out.append(n)
    return out


@router.get("")
async def list_notifications(
    auth: Auth,
    db: Db,
    registry: Registry,
    project_uuid: str | None = None,
    type: str | None = None,
    unread: bool = False,
    limit: int = 200,
) -> list[Any]:
    stmt = select(Notification).where(Notification.account_id == auth.account.id)
    if project_uuid:
        stmt = stmt.where(Notification.project_uuid == project_uuid)
    if type:
        stmt = stmt.where(Notification.type == type)
    if unread:
        stmt = stmt.where(Notification.read_at.is_(None))
    stmt = stmt.order_by(Notification.created_at.desc()).limit(max(1, min(limit, 500)))
    rows = list((await db.execute(stmt)).scalars())
    return [
        {
            "id": str(n.id),
            "type": n.type,
            "project_uuid": n.project_uuid,
            "title": n.title,
            "body": n.body,
            "link": n.link,
            "task_id": n.task_id,
            "entity_id": n.entity_id,
            "actor": n.actor,
            "created_at": n.created_at.isoformat(),
            "read": n.read_at is not None,
        }
        for n in await _visible(db, registry, auth, rows)
    ]


@router.get("/unread-count")
async def unread_count(auth: Auth, db: Db, registry: Registry) -> Any:
    rows = await db.execute(
        select(Notification)
        .where(Notification.account_id == auth.account.id, Notification.read_at.is_(None))
        .order_by(Notification.created_at.desc())
        .limit(100)
    )
    return {"count": len(await _visible(db, registry, auth, list(rows.scalars())))}


@router.post("/read", status_code=204)
async def mark_read(body: ReadIn, auth: Auth, db: Db) -> Response:
    stmt = update(Notification).where(
        Notification.account_id == auth.account.id, Notification.read_at.is_(None)
    )
    if not body.all:
        stmt = stmt.where(Notification.id.in_(body.ids))
    await db.execute(stmt.values(read_at=datetime.now(UTC)))
    await db.commit()
    return Response(status_code=204)


@router.get("/prefs")
async def get_prefs(auth: Auth, db: Db) -> Any:
    rows = await db.execute(
        select(NotificationPref).where(NotificationPref.account_id == auth.account.id)
    )
    saved = {p.key: p.enabled for p in rows.scalars()}
    projects = await ids.accessible_projects(db, auth.account)
    return {
        "types": {t: saved.get(f"type:{t}", True) for t in notify.EVENT_TYPES},
        "projects": [
            {"uuid": p.uuid, "title": p.name, "enabled": saved.get(f"project:{p.uuid}", True)}
            for p in projects
        ],
    }


@router.put("/prefs")
async def put_pref(body: PrefIn, auth: Auth, db: Db) -> Any:
    kind, _, value = body.key.partition(":")
    if kind == "project":
        if not await ids.can_access_project(db, auth.account, value):
            raise NotFoundError("project", value)
    elif kind != "type" or value not in notify.EVENT_TYPES:
        raise AppError("invalid_request", "Unknown preference", status_code=400)
    row = await db.get(NotificationPref, (auth.account.id, body.key))
    if row is None:
        db.add(NotificationPref(account_id=auth.account.id, key=body.key, enabled=body.enabled))
    else:
        row.enabled = body.enabled
    await db.commit()
    return await get_prefs(auth, db)


async def _target(
    db: AsyncSession,
    registry: ProjectRegistry,
    auth: AccountAuth,
    project_uuid: str,
    target_id: UUID,
) -> Task | Entity:
    if not await ids.can_access_project(db, auth.account, project_uuid):
        raise NotFoundError("project", project_uuid)
    ctx = await registry.get_project(project_uuid, db)
    async with ctx.session_factory() as pdb:
        task = await pdb.get(Task, target_id)
        entity = None if task else await pdb.get(Entity, target_id)
    eid = task.entity_id if task else (entity.id if entity else None)
    if eid is None or not await notify.can_see(
        db,
        registry,
        auth.account,
        project_uuid,
        entity_id=eid,
        task_id=task.id if task else None,
    ):
        raise NotFoundError("target", str(target_id))
    target = task or entity
    assert target is not None
    return target


@router.get("/watch/{project_uuid}/{target_id}")
async def get_watch(
    project_uuid: str, target_id: UUID, auth: Auth, db: Db, registry: Registry
) -> Any:
    target = await _target(db, registry, auth, project_uuid, target_id)
    people: list[Account] = []
    if isinstance(target, Task):
        ctx = await registry.get_project(project_uuid, db)
        async with ctx.session_factory() as pdb:
            people = await notify.participants(db, pdb, project_uuid, target)
    else:
        rows = await db.execute(
            select(Account)
            .join(Watcher, Watcher.account_id == Account.id)
            .where(
                Watcher.project_uuid == project_uuid,
                Watcher.target_id == str(target_id),
                Watcher.enabled,
            )
        )
        people = list(rows.scalars())
    return {
        "enabled": auth.account.id in {p.id for p in people},
        "participants": [{"id": str(p.id), "name": p.display_name} for p in people],
    }


@router.put("/watch/{project_uuid}/{target_id}")
async def put_watch(
    project_uuid: str, target_id: UUID, body: WatchIn, auth: Auth, db: Db, registry: Registry
) -> Any:
    await _target(db, registry, auth, project_uuid, target_id)
    row = await db.get(Watcher, (project_uuid, str(target_id), auth.account.id))
    if row is None:
        db.add(
            Watcher(
                project_uuid=project_uuid,
                target_id=str(target_id),
                account_id=auth.account.id,
                enabled=body.enabled,
            )
        )
    else:
        row.enabled = body.enabled
    await db.commit()
    return await get_watch(project_uuid, target_id, auth, db, registry)
