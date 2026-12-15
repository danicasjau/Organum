"""Cost Control and Super Admin Cost Control (§4, §5)."""

from __future__ import annotations

import asyncio
import secrets
from datetime import date
from pathlib import Path
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Query, Response, UploadFile
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_app_db, get_project_registry, get_settings_dep
from app.core.errors import AppError, ConflictError, NotFoundError
from app.core.project_registry import ProjectRegistry
from app.core.security import AccountAuth, get_account_auth, get_super_auth
from app.core.settings import Settings
from app.models.app_db import KnownProject
from app.models.cost import (
    CostAttachment,
    CostDate,
    CostEventuality,
    CostItem,
    CostRequirement,
    CostScope,
    CostSource,
    CostVersion,
)
from app.models.identity import Account, ProjectInfo, ProjectStudio, Studio
from app.models.project_db import Department, Entity, Task
from app.services import cost_math as cm
from app.services import cost_service as cs
from app.services import identity_service as ids
from app.services import report_export as rx

router = APIRouter(prefix="/cost", tags=["cost"])

Auth = Annotated[AccountAuth, Depends(get_account_auth)]
Super = Annotated[AccountAuth, Depends(get_super_auth)]
Db = Annotated[AsyncSession, Depends(get_app_db)]
Registry = Annotated[ProjectRegistry, Depends(get_project_registry)]
Config = Annotated[Settings, Depends(get_settings_dep)]
Money = Annotated[float, Field(ge=-1e12, le=1e12, allow_inf_nan=False)]
Day = date  # alias: fields called "date" would shadow the type
Fmt = Literal["csv", "xlsx", "pdf"]
_MAX_FILE = 20 * 1024 * 1024
_MAX_SPAN_MONTHS = 600


class RequirementIn(BaseModel):
    id: UUID | None = None
    # New requirements are tasks; departments and entities are kept for older rows.
    kind: Literal["task", "department", "entity"]
    target_id: str = Field(max_length=36)
    status: str = Field(default="APP", max_length=32)
    depends_on: UUID | None = None


class DateIn(BaseModel):
    id: UUID | None = None
    label: str = ""
    start: Day | None = None
    date: Day
    requirements: list[RequirementIn] = []

    @model_validator(mode="after")
    def _order(self) -> DateIn:
        if self.start is not None and self.start > self.date:
            raise ValueError("The window starts after its deadline")
        return self


class BindingIn(BaseModel):
    """ "Linked to" is always an entity."""

    kind: Literal["entity"]
    id: str = Field(max_length=64)


class SourceIn(BaseModel):
    rev: int | None = None
    name: str = Field(min_length=1, max_length=256)
    origin: Literal["public", "private"] = "public"
    expected: Money = 0
    granted: Money = 0
    notes: str = ""
    incentive_base: Money = 0
    incentive_pct: float = Field(default=0, ge=0, le=100)
    incentive_claimed: Money = 0
    bindings: list[BindingIn] = []
    dates: list[DateIn] = []


class EventualityIn(BaseModel):
    id: UUID | None = None
    delta: Money
    date: Day | None = None
    reason: str = ""


class ItemIn(BaseModel):
    rev: int | None = None
    name: str = Field(min_length=1, max_length=256)
    type: Literal["one_time", "limited", "periodical"] = "one_time"
    start: date
    end: date | None = None
    amount: Money = 0
    monthly: Money = 0
    paid: bool = False
    description: str = ""
    tags: list[Annotated[str, Field(min_length=1, max_length=64)]] = []
    task_id: str | None = None
    entities: list[Annotated[str, Field(min_length=1, max_length=36)]] = []
    eventualities: list[EventualityIn] = []

    @model_validator(mode="after")
    def _period(self) -> ItemIn:
        self.tags = list(dict.fromkeys(t.strip() for t in self.tags if t.strip()))
        if self.type == "one_time":
            self.end = None
            return self
        if self.end is None:
            raise ValueError("This cost type needs an end date")
        if self.end < self.start:
            raise ValueError("End date is before the start date")
        if len(cm.months_between(self.start, self.end)) > _MAX_SPAN_MONTHS:
            raise ValueError("The period is too long")
        return self


class MoveIn(BaseModel):
    rev: int
    start: date
    end: date | None = None


class PaidIn(BaseModel):
    rev: int
    paid: bool


class BudgetIn(BaseModel):
    total_budget: Money


class ProjectionIn(BaseModel):
    """Expected spending per month; a month left out has no expectation."""

    months: dict[Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")], Money]


class EntityBindIn(BaseModel):
    entity_id: str = Field(min_length=1, max_length=36)
    rev: int | None = None
    # New price: the amount of a one-time or limited cost, the monthly cost of a periodical one.
    price: Money | None = None


class SaveIn(BaseModel):
    label: str = Field(default="", max_length=256)


class ImportIn(BaseModel):
    mapping: dict[str, int]
    rows: list[list[str]] = Field(max_length=rx.MAX_ROWS)
    skip: list[int] = []


# --- overview -------------------------------------------------------------------------------


@router.get("/scopes")
async def list_scopes(auth: Auth, db: Db) -> list[Any]:
    access = await cs.list_access(db, auth)
    names = {p.uuid: p.name for p in (await db.execute(select(KnownProject))).scalars()}
    studios = {s.id: s for s in (await db.execute(select(Studio))).scalars()}
    colors = {i.project_uuid: i.color for i in (await db.execute(select(ProjectInfo))).scalars()}
    return [
        {
            "project_uuid": a.project_uuid,
            "project_title": names[a.project_uuid],
            "project_color": colors.get(a.project_uuid, "--series-1"),
            "studio_id": str(a.studio_id),
            "studio_name": studios[a.studio_id].name,
            "can_write": a.can_write,
            "can_drag": a.can_drag,
            "denied_tabs": sorted(a.denied_tabs),
        }
        for a in access
        if a.studio_id in studios
    ]


@router.get("/tags")
async def tags(auth: Auth, db: Db) -> list[str]:
    await cs.list_access(db, auth)
    return await cs.all_tags(db)


@router.get("/{project_uuid}/{studio_id}/targets")
async def binding_targets(
    project_uuid: str, studio_id: UUID, auth: Auth, db: Db, registry: Registry
) -> Any:
    """Departments, entities, tasks and people that can be bound, as the caller sees them."""
    await cs.require_scope(db, auth, project_uuid, studio_id)
    hidden = await _hidden_entities(db, auth, registry, project_uuid)
    ctx = await registry.get_project(project_uuid, db)
    async with ctx.session_factory() as pdb:
        depts = (await pdb.execute(select(Department.id, Department.name))).all()
        ents = (
            await pdb.execute(
                select(Entity.id, Entity.name, Entity.rel_path).where(Entity.archived_at.is_(None))
            )
        ).all()
        tasks = (
            await pdb.execute(
                select(
                    Task.id,
                    Task.task_code,
                    Task.entity_id,
                    Task.task_name,
                    Task.status,
                    Task.ideal_start_date,
                    Task.ideal_finish_date,
                )
            )
        ).all()
    names = {i: n for i, n, _p in ents}
    people = await db.execute(select(Account.id, Account.display_name).where(Account.active))
    from app.api.v1.directory_routes import list_members

    members = {m["account_id"] for m in await list_members(project_uuid, auth, db)}
    return {
        "departments": [{"id": str(i), "name": n} for i, n in depts],
        "entities": [{"id": str(i), "name": p} for i, _n, p in ents if i not in hidden],
        "tasks": [
            {
                "id": str(i),
                "name": f"{c} · {names.get(e, '?')}{f' {n}' if n else ''}",
                "status": st,
                "start": s.isoformat() if s else None,
                "finish": f.isoformat() if f else None,
            }
            for i, c, e, n, st, s, f in tasks
            if e not in hidden
        ],
        "users": [{"id": str(i), "name": n} for i, n in people.all() if str(i) in members],
    }


async def _hidden_entities(
    db: AsyncSession, auth: AccountAuth, registry: ProjectRegistry, project_uuid: str
) -> set[UUID]:
    from app.core.security import build_auth_context

    ctx = await build_auth_context(db, registry, auth.account, auth.session, project_uuid)
    return {e for e, level in ctx.entity_levels.items() if level == 0}


# --- financing ------------------------------------------------------------------------------


@router.get("/{project_uuid}/{studio_id}/financing")
async def financing(
    project_uuid: str, studio_id: UUID, auth: Auth, db: Db, registry: Registry
) -> Any:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, tab="financing")
    out = await cs.financing_out(db, registry, scope)
    await _mask_hidden(db, auth, registry, project_uuid, out)
    await db.commit()
    return out


async def _mask_hidden(
    db: AsyncSession, auth: AccountAuth, registry: ProjectRegistry, project_uuid: str, fin: Any
) -> None:
    """Never reveal the title of an entity the caller cannot see."""
    hidden = {str(e) for e in await _hidden_entities(db, auth, registry, project_uuid)}
    if not hidden:
        return
    for s in fin["sources"]:
        s["bindings"] = [b for b in s["bindings"] if b["id"] not in hidden]
        for d in s["dates"]:
            for r in d["requirements"]:
                if r["target_id"] in hidden:
                    r["target_name"] = "(restricted)"


@router.put("/{project_uuid}/{studio_id}/budget", status_code=204)
async def put_budget(
    project_uuid: str, studio_id: UUID, body: BudgetIn, auth: Auth, db: Db
) -> Response:
    scope, _ = await cs.require_scope(
        db, auth, project_uuid, studio_id, write=True, tab="financing"
    )
    old, scope.total_budget = scope.total_budget, cm.to_cents(body.total_budget)
    await _audit(db, auth, scope, "cost.budget", scope.id, {"total": [old, scope.total_budget]})
    await db.commit()
    return Response(status_code=204)


async def _audit(
    db: AsyncSession, auth: AccountAuth, scope: CostScope, action: str, rid: object, diff: Any
) -> None:
    await ids.audit(
        db,
        auth.account.id,
        action,
        "cost",
        rid,
        {"scope": str(scope.id), **diff},
        scope.project_uuid,
    )


def _check_rev(current: int, given: int | None) -> None:
    if given is not None and given != current:
        raise ConflictError("Someone else changed this row: reload before saving")


async def _write_source(db: AsyncSession, s: CostSource, body: SourceIn) -> None:
    s.name, s.origin, s.notes = body.name.strip(), body.origin, body.notes
    s.expected, s.granted = cm.to_cents(body.expected), cm.to_cents(body.granted)
    s.incentive_base = cm.to_cents(body.incentive_base)
    s.incentive_pct = body.incentive_pct
    s.incentive_claimed = cm.to_cents(body.incentive_claimed)
    s.bindings = [b.model_dump() for b in body.bindings]
    db.add(s)
    await db.flush()
    # Ids are only reusable when they already belong to this source.
    own_dates = set(
        (await db.execute(select(CostDate.id).where(CostDate.source_id == s.id))).scalars()
    )
    own_reqs = set(
        (
            await db.execute(
                select(CostRequirement.id).where(CostRequirement.date_id.in_(own_dates))
            )
        ).scalars()
    )
    await db.execute(delete(CostRequirement).where(CostRequirement.date_id.in_(own_dates)))
    await db.execute(delete(CostDate).where(CostDate.source_id == s.id))
    await db.flush()
    cs.forget_rows(db, CostDate, CostRequirement)
    for d in body.dates:
        did = d.id if d.id in own_dates and d.id else cs.new_id()
        db.add(CostDate(id=did, source_id=s.id, label=d.label, start=d.start, date=d.date))
        await db.flush()
        for r in d.requirements:
            rid = r.id if r.id in own_reqs and r.id else cs.new_id()
            db.add(
                CostRequirement(
                    id=rid,
                    date_id=did,
                    kind=r.kind,
                    target_id=r.target_id,
                    status=r.status,
                    depends_on=r.depends_on if r.depends_on != rid else None,
                )
            )


@router.post("/{project_uuid}/{studio_id}/sources", status_code=201)
async def create_source(
    project_uuid: str, studio_id: UUID, body: SourceIn, auth: Auth, db: Db
) -> Any:
    scope, _ = await cs.require_scope(
        db, auth, project_uuid, studio_id, write=True, tab="financing"
    )
    s = CostSource(id=cs.new_id(), scope_id=scope.id)
    await _write_source(db, s, body)
    await _audit(db, auth, scope, "cost.source.created", s.id, {"name": body.name})
    await db.commit()
    return {"id": str(s.id)}


async def _source(db: AsyncSession, scope: CostScope, sid: UUID) -> CostSource:
    s = await db.get(CostSource, sid)
    if s is None or s.scope_id != scope.id:
        raise NotFoundError("source", str(sid))
    return s


async def _drag_check(access: cs.CostAccess, changed: bool) -> None:
    if changed and not access.can_drag:
        raise AppError(
            "forbidden", "You are not allowed to move dates (schedule.drag)", status_code=403
        )


@router.put("/{project_uuid}/{studio_id}/sources/{source_id}", status_code=204)
async def update_source(
    project_uuid: str, studio_id: UUID, source_id: UUID, body: SourceIn, auth: Auth, db: Db
) -> Response:
    scope, access = await cs.require_scope(
        db, auth, project_uuid, studio_id, write=True, tab="financing"
    )
    s = await _source(db, scope, source_id)
    _check_rev(s.rev, body.rev)
    old = {
        d.id: (d.start, d.date)
        for d in (
            await db.execute(select(CostDate).where(CostDate.source_id == source_id))
        ).scalars()
    }
    moved = any(d.id in old and old[d.id] != (d.start, d.date) for d in body.dates if d.id)
    await _drag_check(access, moved)
    before = {"name": s.name, "expected": s.expected, "granted": s.granted}
    s.rev += 1
    await _write_source(db, s, body)
    await _audit(db, auth, scope, "cost.source.updated", source_id, {"before": before})
    await db.commit()
    return Response(status_code=204)


@router.patch("/{project_uuid}/{studio_id}/sources/{source_id}/dates/{date_id}", status_code=204)
async def move_source_date(
    project_uuid: str,
    studio_id: UUID,
    source_id: UUID,
    date_id: UUID,
    body: MoveIn,
    auth: Auth,
    db: Db,
) -> Response:
    """Financing Gantt: only dates change, and only with schedule.drag."""
    scope, access = await cs.require_scope(
        db, auth, project_uuid, studio_id, write=True, tab="financing"
    )
    s = await _source(db, scope, source_id)
    _check_rev(s.rev, body.rev)
    await _drag_check(access, True)
    d = await db.get(CostDate, date_id)
    if d is None or d.source_id != s.id:
        raise NotFoundError("date", str(date_id))
    when = body.end or body.start
    if body.start > when:
        raise AppError("invalid_dates", "End date is before the start date", status_code=400)
    diff = {"date": [d.date.isoformat(), when.isoformat()]}
    d.date, d.start = when, (body.start if body.end else d.start)
    s.rev += 1
    await _audit(db, auth, scope, "cost.source.updated", source_id, diff)
    await db.commit()
    return Response(status_code=204)


@router.delete("/{project_uuid}/{studio_id}/sources/{source_id}", status_code=204)
async def delete_source(
    project_uuid: str, studio_id: UUID, source_id: UUID, auth: Auth, db: Db
) -> Response:
    scope, _ = await cs.require_scope(
        db, auth, project_uuid, studio_id, write=True, tab="financing"
    )
    s = await _source(db, scope, source_id)
    await _audit(db, auth, scope, "cost.source.deleted", source_id, {"name": s.name})
    await db.delete(s)
    await db.commit()
    return Response(status_code=204)


# --- spending -------------------------------------------------------------------------------


@router.get("/{project_uuid}/{studio_id}/items")
async def list_items(
    project_uuid: str,
    studio_id: UUID,
    auth: Auth,
    db: Db,
    registry: Registry,
    all_studios: bool = False,
) -> list[Any]:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, tab="spending")
    out = await cs.items_out(db, scope)
    if all_studios:
        for a in await cs.list_access(db, auth):
            same = a.project_uuid == project_uuid and a.studio_id != studio_id
            if same and "spending" not in a.denied_tabs:
                out += await cs.items_out(db, await cs.get_scope(db, project_uuid, a.studio_id))
    hidden = {str(e) for e in await _hidden_entities(db, auth, registry, project_uuid)}
    await db.commit()
    return [_mask_item(r, hidden) for r in out]


def _mask_item(row: Any, hidden: set[str]) -> Any:
    """Never reveal that a cost pays for an entity the caller cannot see."""
    if hidden:
        row["entities"] = [e for e in row["entities"] if e not in hidden]
    return row


async def _entities_to_store(
    db: AsyncSession,
    auth: AccountAuth,
    registry: ProjectRegistry,
    project_uuid: str,
    before: list[str],
    given: list[str],
) -> list[str]:
    """The entity list to save: the given ones (which must exist and be visible) plus any
    hidden ones already bound, which the caller could neither see nor remove."""
    hidden = {str(e) for e in await _hidden_entities(db, auth, registry, project_uuid)}
    wanted = [e for e in dict.fromkeys(given) if e not in hidden]
    if wanted:
        ids_: list[UUID] = []
        for e in wanted:
            try:
                ids_.append(UUID(e))
            except ValueError as exc:
                raise NotFoundError("entity", e) from exc
        ctx = await registry.get_project(project_uuid, db)
        async with ctx.session_factory() as pdb:
            found = {
                str(x)
                for x in (
                    await pdb.execute(
                        select(Entity.id).where(Entity.id.in_(ids_), Entity.archived_at.is_(None))
                    )
                ).scalars()
            }
        missing = [e for e in wanted if e not in found]
        if missing:
            raise NotFoundError("entity", missing[0])
    return wanted + [e for e in before if e in hidden and e not in wanted]


async def _write_item(db: AsyncSession, i: CostItem, body: ItemIn) -> None:
    i.name, i.type, i.paid = body.name.strip(), body.type, body.paid
    i.start, i.end = body.start, body.end
    i.amount = 0 if body.type == "periodical" else cm.to_cents(body.amount)
    i.monthly = cm.to_cents(body.monthly) if body.type == "periodical" else 0
    i.description, i.tags, i.task_id = body.description, body.tags, body.task_id
    db.add(i)
    await db.flush()
    await cs.ensure_tags(db, body.tags)
    own = {
        e.id: e
        for e in (
            await db.execute(select(CostEventuality).where(CostEventuality.item_id == i.id))
        ).scalars()
    }
    keep: set[UUID] = set()
    for e in body.eventualities:
        row = own.get(e.id) if e.id else None
        if row is None:
            row = CostEventuality(id=cs.new_id(), item_id=i.id)
            db.add(row)
        row.delta, row.date, row.reason = cm.to_cents(e.delta), e.date, e.reason
        keep.add(row.id)
    for eid, row in own.items():
        if eid not in keep:
            await db.delete(row)


async def _item(db: AsyncSession, scope: CostScope, item_id: UUID) -> CostItem:
    i = await db.get(CostItem, item_id)
    if i is None or i.scope_id != scope.id:
        raise NotFoundError("cost", str(item_id))
    return i


async def _item_response(
    db: AsyncSession,
    scope: CostScope,
    item_id: UUID,
    auth: AccountAuth | None = None,
    registry: ProjectRegistry | None = None,
) -> Any:
    row = next(r for r in await cs.items_out(db, scope) if r["id"] == str(item_id))
    if auth is not None and registry is not None:
        hidden = {str(e) for e in await _hidden_entities(db, auth, registry, scope.project_uuid)}
        row = _mask_item(row, hidden)
    return row


@router.post("/{project_uuid}/{studio_id}/items", status_code=201)
async def create_item(
    project_uuid: str, studio_id: UUID, body: ItemIn, auth: Auth, db: Db, registry: Registry
) -> Any:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    i = CostItem(id=cs.new_id(), scope_id=scope.id)
    i.entities = await _entities_to_store(db, auth, registry, project_uuid, [], body.entities)
    await _write_item(db, i, body)
    await _audit(db, auth, scope, "cost.item.created", i.id, {"name": i.name})
    await db.commit()
    return await _item_response(db, scope, i.id, auth, registry)


@router.post("/preview")
async def preview_item(body: ItemIn, auth: Auth, db: Db) -> Any:
    """Totals of an unsaved draft, computed by the same code as every other view."""
    await cs.list_access(db, auth)
    line = cm.CostLine(
        body.type,
        body.start,
        body.end,
        cm.to_cents(body.amount),
        cm.to_cents(body.monthly),
        tuple(cm.Eventuality(cm.to_cents(e.delta), e.date) for e in body.eventualities),
    )
    return {
        "base": cm.to_units(cm.base_total(line)),
        "projected": cm.to_units(cm.projected_total(line)),
        "months": {k: cm.to_units(v) for k, v in cm.monthly_breakdown(line).items()},
    }


@router.put("/{project_uuid}/{studio_id}/items/{item_id}")
async def update_item(
    project_uuid: str,
    studio_id: UUID,
    item_id: UUID,
    body: ItemIn,
    auth: Auth,
    db: Db,
    registry: Registry,
) -> Any:
    scope, access = await cs.require_scope(
        db, auth, project_uuid, studio_id, write=True, tab="spending"
    )
    i = await _item(db, scope, item_id)
    _check_rev(i.rev, body.rev)
    await _drag_check(access, (i.start, i.end) != (body.start, body.end))
    before = {"name": i.name, "amount": i.amount, "monthly": i.monthly, "start": str(i.start)}
    i.rev += 1
    i.entities = await _entities_to_store(
        db, auth, registry, project_uuid, list(i.entities or []), body.entities
    )
    await _write_item(db, i, body)
    await _audit(db, auth, scope, "cost.item.updated", item_id, {"before": before})
    await db.commit()
    return await _item_response(db, scope, item_id, auth, registry)


@router.patch("/{project_uuid}/{studio_id}/items/{item_id}/paid")
async def set_paid(
    project_uuid: str,
    studio_id: UUID,
    item_id: UUID,
    body: PaidIn,
    auth: Auth,
    db: Db,
    registry: Registry,
) -> Any:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    i = await _item(db, scope, item_id)
    _check_rev(i.rev, body.rev)
    i.paid, i.rev = body.paid, i.rev + 1
    await _audit(db, auth, scope, "cost.item.updated", item_id, {"paid": body.paid})
    await db.commit()
    return await _item_response(db, scope, item_id, auth, registry)


@router.patch("/{project_uuid}/{studio_id}/items/{item_id}/move")
async def move_item(
    project_uuid: str,
    studio_id: UUID,
    item_id: UUID,
    body: MoveIn,
    auth: Auth,
    db: Db,
    registry: Registry,
) -> Any:
    scope, access = await cs.require_scope(
        db, auth, project_uuid, studio_id, write=True, tab="cashflow"
    )
    await _drag_check(access, True)
    i = await _item(db, scope, item_id)
    _check_rev(i.rev, body.rev)
    try:
        new = cm.moved(cs.line_of(i, []), body.start, body.end)
    except ValueError as exc:
        raise AppError("invalid_dates", str(exc), status_code=400) from exc
    if new.end and len(cm.months_between(new.start, new.end)) > _MAX_SPAN_MONTHS:
        raise AppError("invalid_dates", "The period is too long", status_code=400)
    diff = {"start": [str(i.start), str(new.start)], "end": [str(i.end), str(new.end)]}
    i.start, i.end, i.rev = new.start, new.end, i.rev + 1
    await _audit(db, auth, scope, "cost.item.updated", item_id, diff)
    await db.commit()
    return await _item_response(db, scope, item_id, auth, registry)


@router.post("/{project_uuid}/{studio_id}/items/{item_id}/entities")
async def bind_entity(
    project_uuid: str,
    studio_id: UUID,
    item_id: UUID,
    body: EntityBindIn,
    auth: Auth,
    db: Db,
    registry: Registry,
) -> Any:
    """Bind an entity to a cost and, optionally, change the cost's price."""
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    i = await _item(db, scope, item_id)
    _check_rev(i.rev, body.rev)
    before = list(i.entities or [])
    added = await _entities_to_store(db, auth, registry, project_uuid, [], [body.entity_id])
    if not added:
        raise NotFoundError("entity", body.entity_id)
    diff: dict[str, Any] = {"entity": body.entity_id}
    i.entities = list(dict.fromkeys([*before, *added]))
    if body.price is not None:
        field = "monthly" if i.type == "periodical" else "amount"
        old = getattr(i, field)
        setattr(i, field, cm.to_cents(body.price))
        diff[field] = [old, getattr(i, field)]
    i.rev += 1
    await _audit(db, auth, scope, "cost.item.entity_bound", item_id, diff)
    await db.commit()
    return await _item_response(db, scope, item_id, auth, registry)


@router.delete("/{project_uuid}/{studio_id}/items/{item_id}/entities/{entity_id}", status_code=204)
async def unbind_entity(
    project_uuid: str, studio_id: UUID, item_id: UUID, entity_id: str, auth: Auth, db: Db
) -> Response:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    i = await _item(db, scope, item_id)
    if entity_id in (i.entities or []):
        i.entities = [e for e in i.entities if e != entity_id]
        i.rev += 1
        await _audit(db, auth, scope, "cost.item.entity_unbound", item_id, {"entity": entity_id})
        await db.commit()
    return Response(status_code=204)


@router.get("/entity/{project_uuid}/{entity_id}/costs")
async def entity_costs(
    project_uuid: str, entity_id: str, auth: Auth, db: Db, registry: Registry
) -> list[Any]:
    """Per studio the caller may budget in this project: the costs bound to the entity."""
    hidden = {str(e) for e in await _hidden_entities(db, auth, registry, project_uuid)}
    if entity_id in hidden:
        raise NotFoundError("entity", entity_id)
    studios = {s.id: s.name for s in (await db.execute(select(Studio))).scalars()}
    out = []
    for a in await cs.list_access(db, auth):
        if a.project_uuid != project_uuid or "spending" in a.denied_tabs:
            continue
        scope = await cs.get_scope(db, project_uuid, a.studio_id)
        rows = [r for r in await cs.items_out(db, scope) if entity_id in r["entities"]]
        out.append(
            {
                "studio_id": str(a.studio_id),
                "studio_name": studios.get(a.studio_id, "?"),
                "can_write": a.can_write,
                "items": [_mask_item(r, hidden) for r in rows],
            }
        )
    await db.commit()
    return out


@router.put("/{project_uuid}/{studio_id}/projection", status_code=204)
async def put_projection(
    project_uuid: str, studio_id: UUID, body: ProjectionIn, auth: Auth, db: Db
) -> Response:
    scope, _ = await cs.require_scope(
        db, auth, project_uuid, studio_id, write=True, tab="financing"
    )
    old = dict(scope.projection or {})
    scope.projection = {m: cm.to_cents(v) for m, v in sorted(body.months.items())}
    await _audit(db, auth, scope, "cost.projection", scope.id, {"before": old})
    await db.commit()
    return Response(status_code=204)


@router.delete("/{project_uuid}/{studio_id}/items/{item_id}", status_code=204)
async def delete_item(
    project_uuid: str, studio_id: UUID, item_id: UUID, auth: Auth, db: Db
) -> Response:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    i = await _item(db, scope, item_id)
    await _audit(db, auth, scope, "cost.item.deleted", item_id, {"name": i.name})
    await db.delete(i)
    await db.commit()
    return Response(status_code=204)


_MAGIC = {b"%PDF-": ("pdf", "application/pdf"), b"\x89PNG": ("png", "image/png")}


async def _attachment_dir(db: AsyncSession, registry: ProjectRegistry, project_uuid: str) -> Path:
    ctx = await registry.get_project(project_uuid, db)
    path = ctx.pipeline_dir / "cost_files"
    path.mkdir(parents=True, exist_ok=True)
    return path


@router.post("/{project_uuid}/{studio_id}/items/{item_id}/attachments", status_code=201)
async def add_attachment(
    project_uuid: str,
    studio_id: UUID,
    item_id: UUID,
    auth: Auth,
    db: Db,
    registry: Registry,
    eventuality_id: UUID | None = None,
    file: UploadFile = File(...),
) -> Any:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    i = await _item(db, scope, item_id)
    if eventuality_id is not None:
        e = await db.get(CostEventuality, eventuality_id)
        if e is None or e.item_id != i.id:
            raise NotFoundError("eventuality", str(eventuality_id))
    raw = await file.read(_MAX_FILE + 1)
    if len(raw) > _MAX_FILE:
        raise AppError("file_too_large", "Attachments are limited to 20 MB", status_code=400)
    kind = next((v for k, v in _MAGIC.items() if raw.startswith(k)), None)
    if kind is None:
        raise AppError("unsupported", "Only PDF and PNG files can be attached", status_code=400)
    name = f"{secrets.token_hex(16)}.{kind[0]}"
    folder = await _attachment_dir(db, registry, project_uuid)
    await asyncio.to_thread((folder / name).write_bytes, raw)
    a = CostAttachment(
        id=cs.new_id(),
        item_id=i.id,
        eventuality_id=eventuality_id,
        name=Path(file.filename or name).name[:255],
        file=name,
        mime=kind[1],
        size=len(raw),
    )
    db.add(a)
    await _audit(db, auth, scope, "cost.attachment.added", i.id, {"name": a.name})
    await db.commit()
    return {"id": str(a.id)}


@router.get("/{project_uuid}/{studio_id}/attachments/{attachment_id}")
async def get_attachment(
    project_uuid: str,
    studio_id: UUID,
    attachment_id: UUID,
    auth: Auth,
    db: Db,
    registry: Registry,
) -> Response:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, tab="spending")
    a = await db.get(CostAttachment, attachment_id)
    if a is None:
        raise NotFoundError("attachment", str(attachment_id))
    await _item(db, scope, a.item_id)
    path = await _attachment_dir(db, registry, project_uuid) / a.file
    if not path.is_file():
        raise NotFoundError("attachment", str(attachment_id))
    from urllib.parse import quote

    return Response(
        await asyncio.to_thread(path.read_bytes),
        media_type=a.mime,
        headers={
            "Content-Disposition": f"inline; filename*=UTF-8''{quote(a.name)}",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.delete("/{project_uuid}/{studio_id}/attachments/{attachment_id}", status_code=204)
async def delete_attachment(
    project_uuid: str, studio_id: UUID, attachment_id: UUID, auth: Auth, db: Db
) -> Response:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    a = await db.get(CostAttachment, attachment_id)
    if a is None:
        raise NotFoundError("attachment", str(attachment_id))
    await _item(db, scope, a.item_id)
    # The file stays: saved versions still point to it.
    await db.delete(a)
    await db.commit()
    return Response(status_code=204)


# --- import ---------------------------------------------------------------------------------

_FIELDS = {
    "name": ("name", "concept", "concepto", "concepte", "nombre", "nom", "description"),
    "start": ("start", "date", "fecha", "data", "inicio", "inici"),
    "end": ("end", "fin", "fi", "end date"),
    "amount": ("amount", "total", "importe", "import", "cost", "coste"),
    "monthly": ("monthly", "monthly cost", "mensual"),
    "type": ("type", "tipo", "tipus"),
    "tags": ("tags", "tag", "etiquetas", "etiquetes", "category"),
    "paid": ("paid", "pagado", "pagat"),
    "description": ("notes", "notas", "comment"),
}
_TRUE = {"yes", "si", "sí", "true", "1", "x", "y"}
_TYPES = {
    "one-time": "one_time",
    "one time": "one_time",
    "one_time": "one_time",
    "limited": "limited",
    "limited time": "limited",
    "periodical": "periodical",
    "monthly": "periodical",
}


@router.post("/{project_uuid}/{studio_id}/import/parse")
async def import_parse(
    project_uuid: str, studio_id: UUID, auth: Auth, db: Db, file: UploadFile = File(...)
) -> Any:
    await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    raw = await file.read(_MAX_FILE + 1)
    if len(raw) > _MAX_FILE:
        raise AppError("file_too_large", "Imports are limited to 20 MB", status_code=400)
    head, rows = await asyncio.to_thread(rx.parse_table, file.filename or "", raw)
    low = [h.lower() for h in head]
    mapping: dict[str, int] = {}
    for key, names in _FIELDS.items():
        for i, h in enumerate(low):
            if i not in mapping.values() and (
                h in names or any(h.startswith(n + " ") for n in names)
            ):
                mapping[key] = i
                break
    return {"headers": head, "rows": rows, "mapping": mapping, "fields": list(_FIELDS)}


def _import_rows(
    body: ImportIn, existing: set[tuple[str, date, int]]
) -> tuple[list[Any], dict[int, ItemIn]]:
    report: list[Any] = []
    good: dict[int, ItemIn] = {}
    seen = set(existing)
    for n, row in enumerate(body.rows):

        def get(key: str, row: list[str] = row) -> str:
            i = body.mapping.get(key, -1)
            return row[i].strip() if 0 <= i < len(row) else ""

        errors: list[str] = []
        start, amount = rx.parse_date(get("start")), rx.parse_amount(get("amount"))
        end, monthly = rx.parse_date(get("end")), rx.parse_amount(get("monthly"))
        name = get("name")
        if not name:
            errors.append("Name is empty")
        if start is None:
            errors.append(f"Start date '{get('start')}' is not a date")
        if get("end") and end is None:
            errors.append(f"End date '{get('end')}' is not a date")
        ctype = _TYPES.get(get("type").lower())
        if get("type") and ctype is None:
            errors.append(f"Unknown type '{get('type')}'")
        ctype = ctype or ("periodical" if monthly else ("limited" if end else "one_time"))
        if ctype == "periodical":
            if monthly is None:
                errors.append("Monthly cost is missing")
        elif amount is None:
            errors.append(f"Amount '{get('amount')}' is not a number")
        duplicate = False
        if not errors and start is not None:
            try:
                item = ItemIn(
                    name=name[:256],
                    type=ctype,
                    start=start,
                    end=end,
                    amount=float(amount or 0),
                    monthly=float(monthly or 0),
                    paid=get("paid").lower() in _TRUE,
                    tags=[
                        t.strip()[:64]
                        for t in get("tags").replace(";", ",").split(",")
                        if t.strip()
                    ],
                    description=get("description")
                    if body.mapping.get("description") != body.mapping.get("name")
                    else "",
                )
                value = cm.to_cents(item.monthly if ctype == "periodical" else item.amount)
                key = (item.name.lower(), item.start, value)
                duplicate = key in seen
                seen.add(key)
                good[n] = item
            except ValueError as exc:
                lines = str(exc).splitlines()
                errors.append(lines[min(2, len(lines) - 1)].strip())
        report.append(
            {
                "row": n,
                "errors": errors,
                "duplicate": duplicate,
                "item": good[n].model_dump(mode="json") if n in good else None,
            }
        )
    return report, good


async def _import_keys(db: AsyncSession, scope: CostScope) -> set[tuple[str, date, int]]:
    return {
        (i.name.lower(), i.start, i.monthly if i.type == "periodical" else i.amount)
        for i, _e, _a in await cs.load_items(db, scope.id)
    }


@router.post("/{project_uuid}/{studio_id}/import/preview")
async def import_preview(
    project_uuid: str, studio_id: UUID, body: ImportIn, auth: Auth, db: Db
) -> Any:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    report, _good = _import_rows(body, await _import_keys(db, scope))
    return {"rows": report}


@router.post("/{project_uuid}/{studio_id}/import/commit")
async def import_commit(
    project_uuid: str, studio_id: UUID, body: ImportIn, auth: Auth, db: Db
) -> Any:
    """Re-validates every row: the preview is never trusted."""
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="spending")
    report, good = _import_rows(body, await _import_keys(db, scope))
    skip = set(body.skip)
    bad = [r["row"] for r in report if r["errors"] and r["row"] not in skip]
    if bad:
        raise AppError("import_errors", f"{len(bad)} rows still have errors", status_code=400)
    chosen = [item for n, item in good.items() if n not in skip]
    for item in chosen:
        await _write_item(db, CostItem(id=cs.new_id(), scope_id=scope.id), item)
    await _audit(db, auth, scope, "cost.import", scope.id, {"rows": len(chosen)})
    await db.commit()
    return {"created": len(chosen)}


# --- cashflow --------------------------------------------------------------------------------


@router.get("/{project_uuid}/{studio_id}/cashflow")
async def cashflow(
    project_uuid: str,
    studio_id: UUID,
    auth: Auth,
    db: Db,
    registry: Registry,
    tag: Annotated[list[str] | None, Query()] = None,
) -> Any:
    scope, access = await cs.require_scope(db, auth, project_uuid, studio_id, tab="cashflow")
    out = await cs.cashflow_out(db, [scope], set(tag or []))
    hidden = {str(e) for e in await _hidden_entities(db, auth, registry, project_uuid)}
    out["items"] = [_mask_item(r, hidden) for r in out["items"]]
    out["dates"] = []
    if "financing" not in access.denied_tabs:
        fin = await cs.financing_out(db, registry, scope)
        out["dates"] = [
            {"source": s["name"], "label": d["label"], "date": d["date"], "alert": d["alert"]}
            for s in fin["sources"]
            for d in s["dates"]
        ]
    await db.commit()
    return out


# --- saves -----------------------------------------------------------------------------------


async def _versions(db: AsyncSession, scope: CostScope) -> list[Any]:
    rows = (
        (
            await db.execute(
                select(CostVersion)
                .where(CostVersion.scope_id == scope.id)
                .order_by(CostVersion.number.desc())
            )
        )
        .scalars()
        .all()
    )
    names = {a.id: a.display_name for a in (await db.execute(select(Account))).scalars()}
    return [
        {
            "id": str(v.id),
            "number": v.number,
            "label": v.label,
            "state": "draft" if n == 0 else "old",
            "is_master": v.id == scope.master_version_id,
            "created_at": v.created_at.isoformat(),
            "created_by": names.get(v.created_by) if v.created_by else None,
            "totals": cs.totals_of(v.snapshot),
        }
        for n, v in enumerate(rows)
    ]


@router.get("/{project_uuid}/{studio_id}/versions")
async def list_versions(
    project_uuid: str, studio_id: UUID, auth: Auth, db: Db, registry: Registry
) -> Any:
    """Saved versions, plus what saving now would record."""
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, tab="saves")
    last = await cs.last_version(db, scope)
    now = await cs.snapshot(db, scope)
    empty: dict[str, Any] = {"total_budget": 0, "sources": [], "items": []}
    out = {
        "current": cs.totals_of(now),
        "diff": cs.diff_snapshots(last.snapshot if last else empty, now),
        "conflicts": await cs.conflicts(db, registry, scope, last.created_at if last else None),
        "versions": await _versions(db, scope),
    }
    await db.commit()
    return out


@router.post("/{project_uuid}/{studio_id}/versions", status_code=201)
async def create_version(
    project_uuid: str, studio_id: UUID, body: SaveIn, auth: Auth, db: Db, registry: Registry
) -> Any:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="saves")
    last = await cs.last_version(db, scope)
    found = await cs.conflicts(db, registry, scope, last.created_at if last else None)
    v = await cs.save_version(db, scope, body.label.strip(), auth.account.id)
    empty: dict[str, Any] = {"total_budget": 0, "sources": [], "items": []}
    diff = cs.diff_snapshots(last.snapshot if last else empty, v.snapshot)
    await _audit(db, auth, scope, "cost.version.saved", v.id, {"number": v.number})
    await db.commit()
    return {"id": str(v.id), "number": v.number, "diff": diff, "conflicts": found}


async def _version(db: AsyncSession, scope: CostScope, vid: UUID) -> CostVersion:
    v = await db.get(CostVersion, vid)
    if v is None or v.scope_id != scope.id:
        raise NotFoundError("version", str(vid))
    return v


@router.get("/{project_uuid}/{studio_id}/versions/{version_id}/diff")
async def version_diff(
    project_uuid: str, studio_id: UUID, version_id: UUID, auth: Auth, db: Db
) -> Any:
    """Difference between a saved version and the working state."""
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, tab="saves")
    v = await _version(db, scope, version_id)
    return cs.diff_snapshots(v.snapshot, await cs.snapshot(db, scope))


@router.post("/{project_uuid}/{studio_id}/versions/{version_id}/master", status_code=204)
async def set_master(
    project_uuid: str, studio_id: UUID, version_id: UUID, auth: Auth, db: Db
) -> Response:
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="saves")
    v = await _version(db, scope, version_id)
    old, scope.master_version_id = scope.master_version_id, v.id
    await _audit(db, auth, scope, "cost.master", v.id, {"master": [str(old), str(v.id)]})
    await db.commit()
    return Response(status_code=204)


@router.post("/{project_uuid}/{studio_id}/versions/{version_id}/restore")
async def restore_version(
    project_uuid: str, studio_id: UUID, version_id: UUID, auth: Auth, db: Db
) -> Any:
    """Restoring never loses work: the current state is saved first, then a new draft is made."""
    scope, _ = await cs.require_scope(db, auth, project_uuid, studio_id, write=True, tab="saves")
    v = await _version(db, scope, version_id)
    snap, number = v.snapshot, v.number
    last = await cs.last_version(db, scope)
    now = await cs.snapshot(db, scope)
    if last is None or cs.diff_snapshots(last.snapshot, now)["changes"]:
        await cs.save_version(db, scope, f"Before restoring v{number}", auth.account.id)
    scope_id = scope.id
    await cs.restore(db, scope, snap)
    fresh = await db.get(CostScope, scope_id)
    assert fresh is not None
    account_id = auth.session.account_id
    new = await cs.save_version(db, fresh, f"Restored from v{number}", account_id)
    await _audit(db, auth, fresh, "cost.version.restored", new.id, {"from": number})
    await db.commit()
    return {"id": str(new.id), "number": new.number}


# --- exports ---------------------------------------------------------------------------------


def _col(key: str, header: str, kind: str = "text") -> dict[str, str]:
    return {"key": key, "header": header, "kind": kind}


async def scope_sheets(
    db: AsyncSession, registry: ProjectRegistry, scope: CostScope, tabs: set[str], prefix: str = ""
) -> list[rx.Sheet]:
    out: list[rx.Sheet] = []
    if "financing" in tabs:
        fin = await cs.financing_out(db, registry, scope)
        out.append(
            {
                "name": f"{prefix}Financing",
                "columns": [
                    _col("name", "Source"),
                    _col("origin", "Origin"),
                    _col("expected", "Expected", "number"),
                    _col("granted", "Granted", "number"),
                    _col("difference", "Difference", "number"),
                    _col("next_date", "Next date", "date"),
                    _col("alert", "Alert"),
                    _col("incentive_base", "Incentive base", "number"),
                    _col("incentive_pct", "Incentive %", "number"),
                    _col("incentive_amount", "Incentive", "number"),
                    _col("incentive_claimed", "Claimed", "number"),
                    _col("pct_incentive_left", "% left to claim", "number"),
                ],
                "rows": [*fin["sources"], {"name": "TOTAL", **fin["totals"]}],
            }
        )
        dates = [
            {
                "source": s["name"],
                **d,
                "req": "; ".join(
                    f"{r['target_name']} = {r['status']}{' (met)' if r['met'] else ''}"
                    for r in d["requirements"]
                ),
            }
            for s in fin["sources"]
            for d in s["dates"]
        ]
        out.append(
            {
                "name": f"{prefix}Important dates",
                "columns": [
                    _col("source", "Source"),
                    _col("label", "Milestone"),
                    _col("start", "From", "date"),
                    _col("date", "Date", "date"),
                    _col("alert", "Alert"),
                    _col("req", "Requirements"),
                ],
                "rows": dates,
            }
        )
        summary = {"total_budget": fin["total_budget"], **fin["totals"]}
        out.append(
            {
                "name": f"{prefix}Budget summary",
                "columns": [_col("k", "Concept"), _col("v", "Value", "number")],
                "rows": [{"k": k.replace("_", " "), "v": v} for k, v in summary.items()],
            }
        )
    if "spending" in tabs:
        items = await cs.items_out(db, scope)
        total = cm.to_units(sum(cm.to_cents(i["projected"]) for i in items))
        base = cm.to_units(sum(cm.to_cents(i["base"]) for i in items))
        out.append(
            {
                "name": f"{prefix}Spending",
                "columns": [
                    _col("name", "Name"),
                    _col("paid", "Paid"),
                    _col("type", "Type"),
                    _col("start", "Start date", "date"),
                    _col("end", "End date", "date"),
                    _col("tags", "Tags"),
                    _col("monthly", "Monthly cost", "number"),
                    _col("base", "Amount", "number"),
                    _col("projected", "Projected total", "number"),
                    _col("description", "Notes"),
                ],
                "rows": [*items, {"name": "TOTAL", "base": base, "projected": total}],
            }
        )
        out.append(
            {
                "name": f"{prefix}Eventualities",
                "columns": [
                    _col("cost", "Cost"),
                    _col("date", "Date", "date"),
                    _col("delta", "Amount", "number"),
                    _col("reason", "Reason"),
                ],
                "rows": [{"cost": i["name"], **e} for i in items for e in i["eventualities"]],
            }
        )
    if "cashflow" in tabs:
        flow = await cs.cashflow_out(db, [scope], set())
        rows: list[Any] = [{"name": i["name"], **i["months"]} for i in flow["items"]]
        if flow["months"]:
            rows.append(
                {
                    "name": "Spent in the period",
                    **dict(zip(flow["months"], flow["spent"], strict=True)),
                }
            )
            rows.append(
                {
                    "name": "Cumulative from start",
                    **dict(zip(flow["months"], flow["cumulative"], strict=True)),
                }
            )
        out.append(
            {
                "name": f"{prefix}Cashflow",
                "columns": [_col("name", "Cost"), *(_col(m, m, "number") for m in flow["months"])],
                "rows": rows,
            }
        )
    if "saves" in tabs:
        out.append(
            {
                "name": f"{prefix}Saves",
                "columns": [
                    _col("number", "Version", "integer"),
                    _col("label", "Label"),
                    _col("state", "State"),
                    _col("is_master", "Master"),
                    _col("created_at", "Saved", "date"),
                    _col("created_by", "By"),
                    _col("projected", "Projected", "number"),
                    _col("granted", "Granted", "number"),
                ],
                "rows": [{**v, **v["totals"]} for v in await _versions(db, scope)],
            }
        )
    return out


def _download(data: bytes, fmt: str, name: str) -> Response:
    safe = "".join(c if c.isalnum() or c in "-_" else "_" for c in name)[:80]
    return Response(
        data,
        media_type=rx.MIME[fmt],
        headers={"Content-Disposition": f'attachment; filename="{safe}.{fmt}"'},
    )


@router.get("/{project_uuid}/{studio_id}/export/{tab}.{fmt}")
async def export_tab(
    project_uuid: str,
    studio_id: UUID,
    tab: Literal["financing", "spending", "cashflow", "saves", "all"],
    fmt: Fmt,
    auth: Auth,
    db: Db,
    registry: Registry,
    cfg: Config,
) -> Response:
    scope, access = await cs.require_scope(
        db, auth, project_uuid, studio_id, tab=None if tab == "all" else tab
    )
    tabs: set[str] = set(cs.TABS) if tab == "all" else {tab}
    tabs -= access.denied_tabs
    title = f"{await cs.scope_label(db, scope)} - {'Cost Control' if tab == 'all' else tab.title()}"
    sheets = await scope_sheets(db, registry, scope, tabs)
    data = await rx.render(fmt, title, sheets, cfg.chromium_path)
    await _audit(db, auth, scope, "cost.export", scope.id, {"tab": tab, "format": fmt})
    await db.commit()
    return _download(data, fmt, title)


# --- super admin (§5) ------------------------------------------------------------------------


async def _super_scopes(
    db: AsyncSession, projects: list[str] | None, studios: list[UUID] | None
) -> list[CostScope]:
    """Every project/studio pair, plus old scopes whose studio was unassigned later."""
    pairs = {
        (p, s)
        for p, s in (
            await db.execute(select(ProjectStudio.project_uuid, ProjectStudio.studio_id))
        ).all()
    }
    for c in (await db.execute(select(CostScope))).scalars():
        pairs.add((c.project_uuid, c.studio_id))
    out = []
    for p, s in sorted(pairs, key=lambda x: (x[0], str(x[1]))):
        if (projects and p not in projects) or (studios and s not in studios):
            continue
        out.append(await cs.get_scope(db, p, s))
    return out


async def _super_rows(
    db: AsyncSession, registry: ProjectRegistry, scopes: list[CostScope]
) -> list[Any]:
    shares = {
        (p.project_uuid, p.studio_id): p.share_pct
        for p in (await db.execute(select(ProjectStudio))).scalars()
    }
    names = {p.uuid: p.name for p in (await db.execute(select(KnownProject))).scalars()}
    studios = {s.id: s for s in (await db.execute(select(Studio))).scalars()}
    rows = []
    for scope in scopes:
        fin = await cs.financing_out(db, registry, scope)
        items = await cs.items_out(db, scope)
        paid = sum(cm.to_cents(i["projected"]) for i in items if i["paid"])
        projected = sum(cm.to_cents(i["projected"]) for i in items)
        t = fin["totals"]
        st = studios.get(scope.studio_id)
        rows.append(
            {
                "project_uuid": scope.project_uuid,
                "project_title": names.get(scope.project_uuid, "?"),
                "studio_id": str(scope.studio_id),
                "studio_name": st.name if st else "?",
                "studio_color": st.color if st else "--series-1",
                "share_pct": shares.get((scope.project_uuid, scope.studio_id), 0.0),
                "budget": fin["total_budget"],
                "expected": t["expected"],
                "granted": t["granted"],
                "spent": cm.to_units(paid),
                "projected": cm.to_units(projected),
                "remaining": cm.to_units(cm.to_cents(t["granted"]) - paid),
                "incentive_amount": t["incentive_amount"],
                "incentive_claimed": t["incentive_claimed"],
                "pct_incentive_left": t["pct_incentive_left"],
                "financing": fin,
                "items": items,
            }
        )
    return rows


_SUM = (
    "budget",
    "expected",
    "granted",
    "spent",
    "projected",
    "remaining",
    "incentive_amount",
    "incentive_claimed",
)


def _group(rows: list[Any], key: str, label: str) -> list[Any]:
    out: dict[str, Any] = {}
    for r in rows:
        g = out.setdefault(r[key], {"id": r[key], "name": r[label], **dict.fromkeys(_SUM, 0)})
        for k in _SUM:
            g[k] += cm.to_cents(r[k])
    for g in out.values():
        for k in _SUM:
            g[k] = cm.to_units(g[k])
    return list(out.values())


@router.get("/super/overview")
async def super_overview(
    _auth: Super,
    db: Db,
    registry: Registry,
    project: Annotated[list[str] | None, Query()] = None,
    studio: Annotated[list[UUID] | None, Query()] = None,
) -> Any:
    rows = await _super_rows(db, registry, await _super_scopes(db, project, studio))
    await db.commit()
    return {
        "scopes": rows,
        "projects": _group(rows, "project_uuid", "project_title"),
        "studios": _group(rows, "studio_id", "studio_name"),
    }


@router.get("/super/export.{fmt}")
async def super_export(
    fmt: Fmt,
    auth: Super,
    db: Db,
    registry: Registry,
    cfg: Config,
    project: Annotated[list[str] | None, Query()] = None,
    studio: Annotated[list[UUID] | None, Query()] = None,
) -> Response:
    scopes = await _super_scopes(db, project, studio)
    rows = await _super_rows(db, registry, scopes)
    money = [_col(k, k.replace("_", " ").title(), "number") for k in _SUM]
    sheets: list[rx.Sheet] = [
        {
            "name": "By project",
            "columns": [_col("name", "Project"), *money],
            "rows": _group(rows, "project_uuid", "project_title"),
        },
        {
            "name": "By studio",
            "columns": [_col("name", "LinkedStudio"), *money],
            "rows": _group(rows, "studio_id", "studio_name"),
        },
        {
            "name": "Share of production",
            "columns": [
                _col("project_title", "Project"),
                _col("studio_name", "LinkedStudio"),
                _col("share_pct", "Share %", "number"),
            ],
            "rows": rows,
        },
    ]
    for scope, row in zip(scopes, rows, strict=True):
        prefix = f"{row['project_title'][:10]}-{row['studio_name'][:8]} "
        sheets += await scope_sheets(db, registry, scope, set(cs.TABS), prefix)
    data = await rx.render(fmt, "Super Admin Cost Control", sheets, cfg.chromium_path)
    await ids.audit(db, auth.account.id, "cost.super_export", "cost", fmt)
    await db.commit()
    return _download(data, fmt, "super_admin_cost_control")
