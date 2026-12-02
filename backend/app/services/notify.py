"""In-app notifications.

Task changes and comments are collected from the ORM flush, so every code path that changes a
task is covered. They are delivered only after the transaction commits. `Channel` is the extension
point for email, Slack or mobile.
"""

from __future__ import annotations

import asyncio
import logging
import re
from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any, ClassVar, Protocol
from uuid import UUID

from sqlalchemy import event, inspect, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session, UOWTransaction

from app.core.project_registry import ProjectRegistry
from app.models.identity import Account, ProjectMember
from app.models.project_db import Task
from app.models.social import Notification, NotificationPref, Watcher
from app.models.tasks import TaskComment, TaskDependency, TaskEvent
from app.models.user import TaskAssignment, User
from app.services import identity_service as ids

log = logging.getLogger(__name__)

EVENT_TYPES = (
    "comment",
    "status",
    "dates",
    "assignment",
    "mention",
    "guest_comment",
    "share_expiry",
    "cost_alert",
)
_DATE_FIELDS = {"ideal_start_date", "ideal_finish_date"}
_MENTION = re.compile(r"(?<![\w@])@([A-Za-z0-9._-]{2,64})")


@dataclass(frozen=True)
class Message:
    type: str
    project_uuid: str
    title: str
    body: str = ""
    link: str = ""
    entity_id: str | None = None
    task_id: str | None = None
    actor: str = ""


class Channel(Protocol):
    async def deliver(self, db: AsyncSession, account: Account, message: Message) -> None: ...


class InAppChannel:
    async def deliver(self, db: AsyncSession, account: Account, message: Message) -> None:
        db.add(
            Notification(
                account_id=account.id,
                project_uuid=message.project_uuid,
                type=message.type,
                title=message.title[:256],
                body=message.body[:2000],
                link=message.link,
                entity_id=message.entity_id,
                task_id=message.task_id,
                actor=message.actor,
            )
        )


class EmailChannel:
    """Emails the notification types the Admin chose in Settings > Email (HTML + text)."""

    _running: ClassVar[set[asyncio.Task[None]]] = set()

    async def deliver(self, db: AsyncSession, account: Account, message: Message) -> None:
        if not account.email:
            return
        from app.core.settings import get_settings
        from app.services import mail_templates as mt
        from app.services import mailer

        rules = await mt.load_automations(db)
        if not rules["notifications"] or message.type not in rules["types"]:
            return
        cfg = await mailer.load_config(db)
        if cfg is None:
            return
        base = get_settings().public_url.rstrip("/")
        link = f"{base}{message.link}" if message.link.startswith("/") else message.link
        text = message.body or message.title
        if message.actor:
            text = f"{message.actor}: {text}"
        plain, html = mt.render(
            title=message.title,
            text=text,
            button="Open in ORGANUM",
            link=link,
            footer=rules["footer"],
        )
        job = asyncio.create_task(
            mailer.send_quietly(cfg, account.email, f"ORGANUM: {message.title}", plain, html)
        )
        self._running.add(job)
        job.add_done_callback(self._running.discard)


CHANNELS: list[Channel] = [InAppChannel(), EmailChannel()]


async def _wants(db: AsyncSession, account: Account, message: Message) -> bool:
    for key in (f"type:{message.type}", f"project:{message.project_uuid}"):
        pref = await db.get(NotificationPref, (account.id, key))
        if pref is not None and not pref.enabled:
            return False
    return True


async def can_see(
    db: AsyncSession,
    registry: ProjectRegistry,
    account: Account,
    project_uuid: str,
    *,
    entity_id: UUID | None = None,
    task_id: UUID | None = None,
    internal_comment: bool = False,
) -> bool:
    """Exactly the rules the API applies: project access, hidden entities and task scope."""
    from app.core.security import build_auth_context
    from app.models.identity import AccountSession
    from app.services.permissions import can

    if not account.active or not await ids.can_access_project(db, account, project_uuid):
        return False
    auth = await build_auth_context(db, registry, account, AccountSession(), project_uuid)
    if entity_id is not None and auth.entity_levels.get(entity_id) == 0:
        return False
    if internal_comment and auth.role.name == "client":
        return False
    if task_id is not None:
        ctx = await registry.get_project(project_uuid, db)
        async with ctx.session_factory() as pdb:
            task = await pdb.get(Task, task_id)
            if task is None or auth.entity_levels.get(task.entity_id) == 0:
                return False
            return (await can(pdb, auth, "task.view", task))[0]
    return True


async def send(
    db: AsyncSession, accounts: Iterable[Account], message: Message, *, skip: UUID | None = None
) -> None:
    for account in {a.id: a for a in accounts}.values():
        if account.id != skip and account.active and await _wants(db, account, message):
            for channel in CHANNELS:
                await channel.deliver(db, account, message)


# --- collection --------------------------------------------------------------------------------


@dataclass
class Change:
    kind: str
    task_id: UUID
    text: str = ""
    visibility: str = "internal"


@dataclass
class Collector:
    """Attached to a request session; flushed rows wait in `pending` until the commit."""

    pending: list[Change] = field(default_factory=list)
    committed: list[Change] = field(default_factory=list)


@event.listens_for(Session, "after_flush")
def _collect(session: Session, _ctx: UOWTransaction) -> None:
    col: Collector | None = session.info.get("notify")
    if col is None:
        return
    for obj in session.new:
        if isinstance(obj, TaskComment):
            col.pending.append(Change("comment", obj.task_id, obj.body, obj.visibility))
        elif isinstance(obj, TaskEvent) and (
            obj.field == "assignments" or obj.field.startswith("assign.")
        ):
            col.pending.append(Change("assignment", obj.task_id))
    for obj in session.dirty:
        if not isinstance(obj, Task):
            continue
        attrs = inspect(obj).attrs
        if attrs.status.history.has_changes():
            col.pending.append(Change("status", obj.id, obj.status))
        moved = [f for f in _DATE_FIELDS if attrs[f].history.has_changes()]
        if moved:
            col.pending.append(
                Change("dates", obj.id, f"{obj.ideal_start_date} to {obj.ideal_finish_date}")
            )


@event.listens_for(Session, "after_commit")
def _committed(session: Session) -> None:
    col: Collector | None = session.info.get("notify")
    if col is not None and col.pending:
        col.committed += col.pending
        col.pending = []


@event.listens_for(Session, "after_rollback")
def _rolled_back(session: Session) -> None:
    col: Collector | None = session.info.get("notify")
    if col is not None:
        col.pending = []


async def _connected(pdb: AsyncSession, task_id: UUID) -> set[UUID]:
    down = await pdb.execute(
        select(TaskDependency.task_id).where(TaskDependency.upstream_task_id == task_id)
    )
    return set(down.scalars().all())


async def participants(
    db: AsyncSession, pdb: AsyncSession, project_uuid: str, task: Task
) -> list[Account]:
    """Assignees, plus people who turned Notify on, minus people who turned it off."""
    names = set(
        (
            await pdb.execute(
                select(User.username)
                .join(TaskAssignment, TaskAssignment.user_id == User.id)
                .where(TaskAssignment.task_id == task.id)
            )
        ).scalars()
    )
    accounts = {
        a.id: a
        for a in (await db.execute(select(Account).where(Account.username.in_(names)))).scalars()
    }
    targets = [str(task.id), str(task.entity_id)]
    rows = (
        (
            await db.execute(
                select(Watcher).where(
                    Watcher.project_uuid == project_uuid, Watcher.target_id.in_(targets)
                )
            )
        )
        .scalars()
        .all()
    )
    # The task toggle is more specific than the entity toggle, so it is applied last.
    for w in sorted(rows, key=lambda w: w.target_id == str(task.id)):
        if not w.enabled:
            accounts.pop(w.account_id, None)
        elif acc := await db.get(Account, w.account_id):
            accounts[acc.id] = acc
    return list(accounts.values())


_TITLES = {
    "comment": "New comment on {t}",
    "mention": "You were mentioned on {t}",
    "status": "{t} is now {x}",
    "dates": "Dates of {t} changed: {x}",
    "assignment": "Assignment of {t} changed",
}


async def dispatch(
    db: AsyncSession,
    registry: ProjectRegistry,
    project_uuid: str,
    changes: list[Change],
    actor: Account | None,
    scope: str,
) -> None:
    """`scope` is the editor's choice for dates/assignments: none, involved or connected."""
    ctx = await registry.get_project(project_uuid, db)
    seen: set[tuple[str, UUID]] = set()
    async with ctx.session_factory() as pdb:
        for c in changes:
            if c.kind != "comment" and (c.kind, c.task_id) in seen:
                continue
            seen.add((c.kind, c.task_id))
            editable = c.kind in ("dates", "assignment")
            if editable and scope == "none":
                continue
            task = await pdb.get(Task, c.task_id)
            if task is None:
                continue
            people = {a.id: a for a in await participants(db, pdb, project_uuid, task)}
            if editable and scope == "connected":
                for tid in await _connected(pdb, task.id):
                    other = await pdb.get(Task, tid)
                    if other is not None:
                        people |= {
                            a.id: a for a in await participants(db, pdb, project_uuid, other)
                        }
            mentioned: dict[UUID, Account] = {}
            if c.kind == "comment":
                names = set(_MENTION.findall(c.text))
                rows = await db.execute(select(Account).where(Account.username.in_(names)))
                mentioned = {a.id: a for a in rows.scalars()}
            for account in (people | mentioned).values():
                visible = await can_see(
                    db,
                    registry,
                    account,
                    project_uuid,
                    entity_id=task.entity_id,
                    task_id=task.id,
                    internal_comment=c.kind == "comment" and c.visibility != "client",
                )
                if c.kind == "comment" and c.visibility == "client":
                    visible = visible and account.role in (
                        "admin",
                        "executive_producer",
                        "producer",
                        "director",
                        "client",
                    )
                if not visible:
                    continue
                kind = "mention" if account.id in mentioned else c.kind
                await send(
                    db,
                    [account],
                    Message(
                        kind,
                        project_uuid,
                        _TITLES[kind].format(t=task.task_code, x=c.text),
                        c.text if c.kind == "comment" else "",
                        f"/tasks?task={task.id}",
                        str(task.entity_id),
                        str(task.id),
                        actor.display_name if actor else "",
                    ),
                    skip=actor.id if actor else None,
                )
    await db.commit()


async def dispatch_safely(app: Any, project_uuid: str, col: Collector, state: Any) -> None:
    """Runs after the request: a notification failure never breaks the change itself."""
    if not col.committed:
        return
    changes, col.committed = col.committed, []
    try:
        async with app.state.app_session_factory() as db:
            actor_id = getattr(state, "account_id", None)
            actor = await db.get(Account, actor_id) if actor_id else None
            await dispatch(
                db,
                app.state.project_registry,
                project_uuid,
                changes,
                actor,
                getattr(state, "notify_scope", "involved"),
            )
    except Exception:
        log.exception("notification dispatch failed")


# --- periodic ------------------------------------------------------------------------------


async def cost_alerts(db: AsyncSession, registry: ProjectRegistry) -> None:
    """Announce red/yellow changes of financing dates to people with access to that company."""
    from app.core.security import AccountAuth
    from app.models.cost import CostDate, CostScope
    from app.models.identity import AccountSession
    from app.models.social import AlertState
    from app.services import cost_service as cs

    today = datetime.now(UTC).date()
    for scope in (await db.execute(select(CostScope))).scalars().all():
        fin = await cs.financing_out(db, registry, scope, today)
        for s in fin["sources"]:
            for d in s["dates"]:
                did = UUID(d["id"])
                row = await db.get(AlertState, did)
                new = d["alert"] or ""
                if (row.state if row else "") == new:
                    continue
                if row is None:
                    if await db.get(CostDate, did) is None:
                        continue
                    db.add(AlertState(date_id=did, state=new))
                else:
                    row.state = new
                if not new:
                    continue
                for account in await project_people(db, scope.project_uuid):
                    auth = AccountAuth(
                        account, AccountSession(), await ids.capabilities_for(db, account.role)
                    )
                    if not auth.is_super and "cost.view" not in auth.capabilities:
                        continue
                    allowed = any(
                        (a.project_uuid, a.studio_id) == (scope.project_uuid, scope.studio_id)
                        and "financing" not in a.denied_tabs
                        for a in await cs.list_access(db, auth)
                    )
                    if allowed:
                        what = "Requirement due" if new == "red" else "Requirement blocked"
                        await send(
                            db,
                            [account],
                            Message(
                                "cost_alert",
                                scope.project_uuid,
                                f"{what}: {s['name']} - {d['label'] or d['date']}",
                                link="/cost?tab=financing",
                            ),
                        )
    await db.commit()


async def project_people(db: AsyncSession, project_uuid: str) -> list[Account]:
    members = select(ProjectMember.account_id).where(ProjectMember.project_uuid == project_uuid)
    rows = await db.execute(
        select(Account).where(
            Account.active,
            Account.id.in_(members) | Account.role.in_(["admin", "executive_producer"]),
        )
    )
    return list(rows.scalars().all())
