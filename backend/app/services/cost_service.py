"""Cost Control: access, serialization, versions, diff and conflicts."""

from __future__ import annotations

import json
import uuid
from collections import defaultdict
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any
from uuid import UUID

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import AppError, NotFoundError
from app.core.project_registry import ProjectRegistry
from app.core.security import AccountAuth
from app.models.app_db import KnownProject
from app.models.cost import (
    CostAttachment,
    CostDate,
    CostEventuality,
    CostItem,
    CostRequirement,
    CostScope,
    CostSource,
    CostTag,
    CostVersion,
)
from app.models.identity import Account, AppAudit, ProjectStudio, Studio
from app.models.project_db import Department, Entity, Task
from app.models.tasks import TaskDependency
from app.services import cost_math as cm
from app.services import identity_service as ids

DEFAULT_TAGS = (
    "initial investment",
    "one-time pays",
    "rent",
    "bills",
    "salaries",
    "preproduction phase",
    "production phase",
    "postproduction phase",
    "marketing",
)
TABS = ("financing", "spending", "cashflow", "saves")


# --- access ---------------------------------------------------------------------------------


@dataclass(frozen=True)
class CostAccess:
    project_uuid: str
    studio_id: UUID
    can_write: bool
    can_drag: bool
    denied_tabs: frozenset[str]


async def list_access(db: AsyncSession, auth: AccountAuth) -> list[CostAccess]:
    """Every (project, studio) the caller may see; 403 for people without Cost Control.

    Producers: their member projects, limited to their home studio plus any studio granted
    explicitly (`cost_studio`) on that project.
    """
    if not auth.is_super and "cost.view" not in auth.capabilities:
        raise AppError("forbidden", "You do not have access to Cost Control", status_code=403)
    out: list[CostAccess] = []
    for p in await ids.accessible_projects(db, auth.account):
        studios = (
            (
                await db.execute(
                    select(ProjectStudio.studio_id).where(ProjectStudio.project_uuid == p.uuid)
                )
            )
            .scalars()
            .all()
        )
        member = await ids.get_member(db, p.uuid, auth.account.id)
        caps = await ids.member_capabilities(db, auth.account, member)
        if "cost.view" not in caps:
            continue
        role = ids.effective_role(auth.account, member)
        grants = [
            g
            for g in await ids.load_grants(db, p.uuid)
            if g.subject_id == (str(auth.account.id) if g.subject_type == "user" else role)
        ]
        denied_tabs = frozenset(
            g.resource_id for g in grants if g.resource_type == "cost_tab" and g.effect == "deny"
        )
        for sid in studios:
            mine = [
                g for g in grants if g.resource_type == "cost_studio" and g.resource_id == str(sid)
            ]
            if not auth.is_super and (
                any(g.effect == "deny" for g in mine) or not (mine or sid == auth.account.studio_id)
            ):
                continue
            write = "cost.edit" in caps and not auth.account.cost_read_only
            if mine and not auth.is_super:
                write = write and max(g.level for g in mine) >= 3
            out.append(
                CostAccess(
                    p.uuid,
                    sid,
                    write,
                    write and "schedule.drag" in caps,
                    frozenset() if auth.is_super else denied_tabs,
                )
            )
    return out


async def require_scope(
    db: AsyncSession,
    auth: AccountAuth,
    project_uuid: str,
    studio_id: UUID,
    *,
    write: bool = False,
    tab: str | None = None,
) -> tuple[CostScope, CostAccess]:
    for a in await list_access(db, auth):
        if a.project_uuid == project_uuid and a.studio_id == studio_id:
            break
    else:
        raise AppError("forbidden", "You do not have access to these costs", status_code=403)
    if tab is not None and tab in a.denied_tabs:
        raise AppError("forbidden", "This Cost Control tab is hidden for you", status_code=403)
    if write and not a.can_write:
        raise AppError("forbidden", "Cost Control is read-only for you", status_code=403)
    return await get_scope(db, project_uuid, studio_id), a


async def get_scope(db: AsyncSession, project_uuid: str, studio_id: UUID) -> CostScope:
    stmt = select(CostScope).where(
        CostScope.project_uuid == project_uuid, CostScope.studio_id == studio_id
    )
    scope = (await db.execute(stmt)).scalar_one_or_none()
    if scope is None:
        scope = CostScope(project_uuid=project_uuid, studio_id=studio_id)
        db.add(scope)
        await db.flush()
    return scope


# --- requirement status ------------------------------------------------------------------------


async def requirement_states(
    db: AsyncSession, registry: ProjectRegistry, project_uuid: str, reqs: list[CostRequirement]
) -> tuple[dict[UUID, bool], dict[str, str], dict[UUID, str]]:
    """Met = the task (or every task of the linked department or entity) reached the status.

    The state of each requirement is `done`, `pending` or `blocked` (its task waits for an
    upstream task that is not approved yet).
    """
    if not reqs:
        return {}, {}, {}
    try:
        ctx = await registry.get_project(project_uuid, db)
    except AppError:
        return {r.id: False for r in reqs}, {}, {r.id: "pending" for r in reqs}
    by_entity: dict[str, list[str]] = defaultdict(list)
    by_dept: dict[str, list[str]] = defaultdict(list)
    by_task: dict[str, list[str]] = {}
    names: dict[str, str] = {}
    blocked: set[str] = set()
    async with ctx.session_factory() as pdb:
        entity_names = {str(i): n for i, n in (await pdb.execute(select(Entity.id, Entity.name)))}
        status_of: dict[str, str] = {}
        for tid, eid, did, status, code, tname in (
            await pdb.execute(
                select(
                    Task.id,
                    Task.entity_id,
                    Task.department_id,
                    Task.status,
                    Task.task_code,
                    Task.task_name,
                )
            )
        ).all():
            by_entity[str(eid)].append(status)
            by_dept[str(did)].append(status)
            by_task[str(tid)] = [status]
            status_of[str(tid)] = status
            names[str(tid)] = f"{code} · {entity_names.get(str(eid), '?')} {tname or ''}".strip()
        for tid, up in (
            await pdb.execute(select(TaskDependency.task_id, TaskDependency.upstream_task_id))
        ).all():
            if status_of.get(str(up)) not in (None, "APP"):
                blocked.add(str(tid))
        names.update(entity_names)
        for rid, name in (await pdb.execute(select(Department.id, Department.name))).all():
            names[str(rid)] = name
    tables = {"entity": by_entity, "department": by_dept, "task": by_task}
    out: dict[UUID, bool] = {}
    for r in reqs:
        states = tables.get(r.kind, by_dept).get(r.target_id, [])
        # Approved work satisfies any weaker requirement.
        out[r.id] = bool(states) and all(s in (r.status, "APP") for s in states)
    by_id = {r.id: r for r in reqs}
    state: dict[UUID, str] = {}
    for r in reqs:
        if out[r.id]:
            state[r.id] = "done"
        elif (r.kind == "task" and r.target_id in blocked) or (
            r.depends_on in by_id and not out[r.depends_on]
        ):
            state[r.id] = "blocked"
        else:
            state[r.id] = "pending"
    return out, names, state


def date_state(states: list[str]) -> str:
    """Colour of a date on the financing calendar."""
    if not states:
        return "none"
    if all(s == "done" for s in states):
        return "done"
    return "blocked" if "blocked" in states else "pending"


# --- serialization -----------------------------------------------------------------------------


def line_of(item: CostItem, evs: list[CostEventuality]) -> cm.CostLine:
    return cm.CostLine(
        item.type,
        item.start,
        item.end,
        item.amount,
        item.monthly,
        tuple(cm.Eventuality(e.delta, e.date) for e in evs),
    )


def item_out(item: CostItem, evs: list[CostEventuality], atts: list[CostAttachment]) -> Any:
    line = line_of(item, evs)

    def files(eid: UUID | None) -> list[Any]:
        return [
            {"id": str(a.id), "name": a.name, "mime": a.mime, "size": a.size}
            for a in atts
            if a.eventuality_id == eid
        ]

    return {
        "id": str(item.id),
        "rev": item.rev,
        "name": item.name,
        "type": item.type,
        "start": item.start.isoformat(),
        "end": item.end.isoformat() if item.end else None,
        "amount": cm.to_units(item.amount),
        "monthly": cm.to_units(item.monthly),
        "paid": item.paid,
        "description": item.description,
        "tags": list(item.tags),
        "task_id": item.task_id,
        "entities": list(item.entities or []),
        "base": cm.to_units(cm.base_total(line)),
        "projected": cm.to_units(cm.projected_total(line)),
        "eventualities": [
            {
                "id": str(e.id),
                "delta": cm.to_units(e.delta),
                "date": e.date.isoformat() if e.date else None,
                "reason": e.reason,
                "attachments": files(e.id),
            }
            for e in evs
        ],
        "attachments": files(None),
        "months": {k: cm.to_units(v) for k, v in cm.monthly_breakdown(line).items()},
    }


async def load_items(
    db: AsyncSession, scope_id: UUID
) -> list[tuple[CostItem, list[CostEventuality], list[CostAttachment]]]:
    items = (
        (
            await db.execute(
                select(CostItem)
                .where(CostItem.scope_id == scope_id)
                .order_by(CostItem.start, CostItem.name)
            )
        )
        .scalars()
        .all()
    )
    ids_ = [i.id for i in items]
    evs: dict[UUID, list[CostEventuality]] = defaultdict(list)
    atts: dict[UUID, list[CostAttachment]] = defaultdict(list)
    if ids_:
        sub = select(CostItem.id).where(CostItem.scope_id == scope_id)
        for e in (
            await db.execute(select(CostEventuality).where(CostEventuality.item_id.in_(sub)))
        ).scalars():
            evs[e.item_id].append(e)
        for a in (
            await db.execute(select(CostAttachment).where(CostAttachment.item_id.in_(sub)))
        ).scalars():
            atts[a.item_id].append(a)
    return [(i, evs[i.id], atts[i.id]) for i in items]


async def items_out(db: AsyncSession, scope: CostScope) -> list[Any]:
    return [
        item_out(i, e, a) | {"project_uuid": scope.project_uuid, "studio_id": str(scope.studio_id)}
        for i, e, a in await load_items(db, scope.id)
    ]


def source_line(s: CostSource) -> cm.SourceLine:
    return cm.SourceLine(
        s.origin, s.expected, s.granted, s.incentive_base, s.incentive_pct, s.incentive_claimed
    )


async def financing_out(
    db: AsyncSession, registry: ProjectRegistry, scope: CostScope, today: date | None = None
) -> Any:
    today = today or datetime.now(UTC).date()
    sources = (
        (
            await db.execute(
                select(CostSource)
                .where(CostSource.scope_id == scope.id)
                .order_by(CostSource.created_at)
            )
        )
        .scalars()
        .all()
    )
    sub = select(CostSource.id).where(CostSource.scope_id == scope.id)
    dates = (
        (
            await db.execute(
                select(CostDate).where(CostDate.source_id.in_(sub)).order_by(CostDate.date)
            )
        )
        .scalars()
        .all()
    )
    dsub = select(CostDate.id).where(CostDate.source_id.in_(sub))
    reqs = list(
        (await db.execute(select(CostRequirement).where(CostRequirement.date_id.in_(dsub))))
        .scalars()
        .all()
    )
    met, names, rstate = await requirement_states(db, registry, scope.project_uuid, reqs)
    known = {str(k): v for k, v in met.items()}
    out = []
    for s in sources:
        dates_out, alerts = [], []
        upcoming: str | None = None
        for d in (x for x in dates if x.source_id == s.id):
            mine = [r for r in reqs if r.date_id == d.id]
            alert = cm.date_alert(
                d.date,
                today,
                [
                    cm.Requirement(
                        str(r.id), met[r.id], str(r.depends_on) if r.depends_on else None
                    )
                    for r in mine
                ],
                known=known,
            )
            if alert:
                alerts.append(alert)
            if d.date >= today and upcoming is None:
                upcoming = d.date.isoformat()
            dates_out.append(
                {
                    "id": str(d.id),
                    "label": d.label,
                    "start": d.start.isoformat() if d.start else None,
                    "date": d.date.isoformat(),
                    "alert": alert,
                    "satisfied": all(met[r.id] for r in mine),
                    "state": date_state([rstate[r.id] for r in mine]),
                    "requirements": [
                        {
                            "id": str(r.id),
                            "kind": r.kind,
                            "target_id": r.target_id,
                            "target_name": names.get(r.target_id, "(missing)"),
                            "status": r.status,
                            "depends_on": str(r.depends_on) if r.depends_on else None,
                            "met": met[r.id],
                            "state": rstate[r.id],
                        }
                        for r in mine
                    ],
                }
            )
        line = source_line(s)
        one = cm.financing_totals([line])
        out.append(
            {
                "id": str(s.id),
                "rev": s.rev,
                "name": s.name,
                "origin": s.origin,
                "expected": cm.to_units(s.expected),
                "granted": cm.to_units(s.granted),
                "difference": cm.to_units(s.granted - s.expected),
                "notes": s.notes,
                "incentive_base": cm.to_units(s.incentive_base),
                "incentive_pct": s.incentive_pct,
                "incentive_claimed": cm.to_units(s.incentive_claimed),
                "incentive_amount": one["incentive_amount"],
                "pct_incentive_left": one["pct_incentive_left"],
                "bindings": s.bindings,
                "dates": dates_out,
                "next_date": upcoming,
                "alert": "red" if "red" in alerts else ("yellow" if alerts else None),
            }
        )
    loaded = await load_items(db, scope.id)
    series = cm.spending_series(
        [line_of(i, e) for i, e, _a in loaded],
        [line_of(i, e) for i, e, _a in loaded if i.paid],
        dict(scope.projection or {}),
    )
    return {
        "project_uuid": scope.project_uuid,
        "studio_id": str(scope.studio_id),
        "total_budget": cm.to_units(scope.total_budget),
        "spending": {
            "months": [m for m, *_ in series],
            "budgeted": [cm.to_units(b) for _m, b, _s, _p in series],
            "spent": [cm.to_units(x) for _m, _b, x, _p in series],
            "projected": [None if p is None else cm.to_units(p) for *_r, p in series],
        },
        "projection": {m: cm.to_units(v) for m, v in sorted((scope.projection or {}).items())},
        "sources": out,
        "totals": cm.financing_totals([source_line(s) for s in sources]),
    }


async def cashflow_out(db: AsyncSession, scopes: list[CostScope], tags: set[str]) -> Any:
    items: list[Any] = []
    lines: list[cm.CostLine] = []
    for scope in scopes:
        for i, e, a in await load_items(db, scope.id):
            if tags and not tags & set(i.tags):
                continue
            lines.append(line_of(i, e))
            items.append(
                item_out(i, e, a)
                | {"project_uuid": scope.project_uuid, "studio_id": str(scope.studio_id)}
            )
    flow = cm.cashflow(lines)
    return {
        "items": items,
        "months": [m for m, _, _ in flow],
        "spent": [cm.to_units(s) for _, s, _ in flow],
        "cumulative": [cm.to_units(c) for _, _, c in flow],
    }


async def scope_label(db: AsyncSession, scope: CostScope) -> str:
    p = await db.get(KnownProject, scope.project_uuid)
    s = await db.get(Studio, scope.studio_id)
    return f"{p.name if p else '?'} / {s.name if s else '?'}"


async def ensure_tags(db: AsyncSession, tags: list[str]) -> None:
    for t in tags:
        if await db.get(CostTag, t) is None:
            db.add(CostTag(name=t))
            await db.flush()


async def all_tags(db: AsyncSession) -> list[str]:
    rows = set((await db.execute(select(CostTag.name))).scalars().all())
    return list(DEFAULT_TAGS) + sorted(rows - set(DEFAULT_TAGS))


# --- snapshots ---------------------------------------------------------------------------------


async def snapshot(db: AsyncSession, scope: CostScope) -> dict[str, Any]:
    """Complete, restorable state. Ids are kept, so a diff can follow an item across versions."""
    items = []
    for i, evs, atts in await load_items(db, scope.id):
        row = item_out(i, evs, atts)
        for derived in ("rev", "months", "base"):
            row.pop(derived)
        row["files"] = [
            {
                "id": str(a.id),
                "name": a.name,
                "file": a.file,
                "mime": a.mime,
                "size": a.size,
                "eventuality_id": str(a.eventuality_id) if a.eventuality_id else None,
            }
            for a in atts
        ]
        items.append(row)
    sources = []
    for s in (
        await db.execute(select(CostSource).where(CostSource.scope_id == scope.id))
    ).scalars():
        dates = []
        for d in (await db.execute(select(CostDate).where(CostDate.source_id == s.id))).scalars():
            reqs = (
                await db.execute(select(CostRequirement).where(CostRequirement.date_id == d.id))
            ).scalars()
            dates.append(
                {
                    "id": str(d.id),
                    "label": d.label,
                    "start": d.start.isoformat() if d.start else None,
                    "date": d.date.isoformat(),
                    "requirements": [
                        {
                            "id": str(r.id),
                            "kind": r.kind,
                            "target_id": r.target_id,
                            "status": r.status,
                            "depends_on": str(r.depends_on) if r.depends_on else None,
                        }
                        for r in reqs
                    ],
                }
            )
        sources.append(
            {
                "id": str(s.id),
                "name": s.name,
                "origin": s.origin,
                "expected": cm.to_units(s.expected),
                "granted": cm.to_units(s.granted),
                "notes": s.notes,
                "incentive_base": cm.to_units(s.incentive_base),
                "incentive_pct": s.incentive_pct,
                "incentive_claimed": cm.to_units(s.incentive_claimed),
                "bindings": s.bindings,
                "dates": dates,
            }
        )
    return {
        "total_budget": cm.to_units(scope.total_budget),
        "projection": {m: cm.to_units(v) for m, v in sorted((scope.projection or {}).items())},
        "sources": sources,
        "items": items,
        "tags": sorted({t for i in items for t in i["tags"]}),
    }


def totals_of(snap: dict[str, Any]) -> dict[str, float]:
    def total(rows: list[Any], key: str) -> float:
        return cm.to_units(sum(cm.to_cents(r[key]) for r in rows))

    return {
        "budget": snap.get("total_budget", 0.0),
        "expected": total(snap.get("sources", []), "expected"),
        "granted": total(snap.get("sources", []), "granted"),
        "projected": total(snap.get("items", []), "projected"),
    }


def diff_snapshots(old: dict[str, Any], new: dict[str, Any]) -> dict[str, Any]:
    changes: list[Any] = []
    for kind in ("sources", "items"):
        a = {r["id"]: r for r in old.get(kind, [])}
        b = {r["id"]: r for r in new.get(kind, [])}
        for rid in [*a, *(x for x in b if x not in a)]:
            before, after = a.get(rid), b.get(rid)
            label = (after or before or {}).get("name", "")
            if before is None or after is None:
                action = "added" if before is None else "removed"
                changes.append({"kind": kind[:-1], "id": rid, "name": label, "action": action})
                continue
            fields = {
                k: [before.get(k), after.get(k)]
                for k in sorted(set(before) | set(after))
                if k != "files" and _canon(before.get(k)) != _canon(after.get(k))
            }
            if fields:
                changes.append(
                    {
                        "kind": kind[:-1],
                        "id": rid,
                        "name": label,
                        "action": "changed",
                        "fields": fields,
                    }
                )
    if old.get("total_budget", 0) != new.get("total_budget", 0):
        changes.append(
            {
                "kind": "budget",
                "id": "budget",
                "name": "Total budget",
                "action": "changed",
                "fields": {"total_budget": [old.get("total_budget", 0), new["total_budget"]]},
            }
        )
    return {"changes": changes, "before": totals_of(old), "after": totals_of(new)}


def _canon(v: Any) -> str:
    if isinstance(v, list):
        return json.dumps(sorted(json.dumps(x, sort_keys=True) for x in v))
    return json.dumps(v, sort_keys=True)


async def conflicts(
    db: AsyncSession, registry: ProjectRegistry, scope: CostScope, since: datetime | None
) -> list[Any]:
    out: list[Any] = []
    today = datetime.now(UTC).date()
    task_dates: dict[str, tuple[str, date | None, date | None]] = {}
    entity_finish: dict[str, date] = {}
    dept_finish: dict[str, date] = {}
    task_finish: dict[str, date] = {}
    try:
        ctx = await registry.get_project(scope.project_uuid, db)
        async with ctx.session_factory() as pdb:
            for t in (await pdb.execute(select(Task))).scalars():
                task_dates[str(t.id)] = (t.task_code, t.ideal_start_date, t.ideal_finish_date)
                if t.ideal_finish_date and t.status != "APP":
                    task_finish[str(t.id)] = t.ideal_finish_date
                    for key, table in (
                        (str(t.entity_id), entity_finish),
                        (str(t.department_id), dept_finish),
                    ):
                        table[key] = max(table.get(key, t.ideal_finish_date), t.ideal_finish_date)
    except AppError:
        pass

    for i, _e, _a in await load_items(db, scope.id):
        linked = task_dates.get(i.task_id or "")
        if linked is None:
            continue
        code, start, finish = linked
        if (start and i.start < start) or (finish and (i.end or i.start) > finish):
            out.append(
                {
                    "kind": "date_range",
                    "id": str(i.id),
                    "name": i.name,
                    "message": f"Dates fall outside task {code} ({start} to {finish})",
                }
            )
    fin = await financing_out(db, registry, scope, today)
    for s in fin["sources"]:
        for d in s["dates"]:
            when = date.fromisoformat(d["date"])
            for r in d["requirements"]:
                if r["met"]:
                    continue
                table = {"entity": entity_finish, "task": task_finish}.get(r["kind"], dept_finish)
                finish = table.get(r["target_id"])
                what = f"{r['target_name']} for '{d['label'] or s['name']}'"
                if when < today:
                    message = f"{what} can no longer be met: the date has passed"
                elif r["target_name"] == "(missing)":
                    message = f"{what} points to something that was deleted"
                elif finish and finish > when:
                    message = f"{what} finishes {finish}, after the date {when}"
                else:
                    continue
                out.append(
                    {"kind": "requirement", "id": s["id"], "name": s["name"], "message": message}
                )
    stmt = select(AppAudit).where(
        AppAudit.project_uuid == scope.project_uuid,
        AppAudit.action.in_(["cost.item.updated", "cost.source.updated"]),
    )
    if since is not None:
        stmt = stmt.where(AppAudit.ts > since)
    editors: dict[str, set[UUID]] = defaultdict(set)
    for row in (await db.execute(stmt)).scalars():
        if row.account_id and (row.diff or {}).get("scope") == str(scope.id):
            editors[row.resource_id].add(row.account_id)
    for rid, who in editors.items():
        if len(who) < 2:
            continue
        row_any: CostItem | CostSource | None = await db.get(CostItem, UUID(rid))
        if row_any is None:
            row_any = await db.get(CostSource, UUID(rid))
        if row_any is None:
            continue
        names = (
            await db.execute(select(Account.display_name).where(Account.id.in_(who)))
        ).scalars()
        out.append(
            {
                "kind": "overlap",
                "id": rid,
                "name": row_any.name,
                "message": f"Edited by {', '.join(sorted(names))} since the last version",
            }
        )
    return out


async def last_version(db: AsyncSession, scope: CostScope) -> CostVersion | None:
    return (
        await db.execute(
            select(CostVersion)
            .where(CostVersion.scope_id == scope.id)
            .order_by(CostVersion.number.desc())
            .limit(1)
        )
    ).scalar_one_or_none()


async def save_version(
    db: AsyncSession, scope: CostScope, label: str, account_id: UUID
) -> CostVersion:
    n = await db.scalar(
        select(func.coalesce(func.max(CostVersion.number), 0)).where(
            CostVersion.scope_id == scope.id
        )
    )
    v = CostVersion(
        scope_id=scope.id,
        number=int(n or 0) + 1,
        label=label,
        snapshot=await snapshot(db, scope),
        created_by=account_id,
    )
    db.add(v)
    await db.flush()
    return v


async def restore(db: AsyncSession, scope: CostScope, snap: dict[str, Any]) -> None:
    """Replace the working state. Attachment files stay on disk, so versions keep them."""
    item_ids = select(CostItem.id).where(CostItem.scope_id == scope.id)
    source_ids = select(CostSource.id).where(CostSource.scope_id == scope.id)
    date_ids = select(CostDate.id).where(CostDate.source_id.in_(source_ids))
    await db.execute(delete(CostAttachment).where(CostAttachment.item_id.in_(item_ids)))
    await db.execute(delete(CostEventuality).where(CostEventuality.item_id.in_(item_ids)))
    await db.execute(delete(CostItem).where(CostItem.scope_id == scope.id))
    await db.execute(delete(CostRequirement).where(CostRequirement.date_id.in_(date_ids)))
    await db.execute(delete(CostDate).where(CostDate.source_id.in_(source_ids)))
    await db.execute(delete(CostSource).where(CostSource.scope_id == scope.id))
    await db.flush()
    forget_rows(
        db, CostItem, CostEventuality, CostAttachment, CostSource, CostDate, CostRequirement
    )
    fresh = await db.get(CostScope, scope.id)
    if fresh is None:
        raise NotFoundError("cost scope", str(scope.id))
    fresh.total_budget = cm.to_cents(snap["total_budget"])
    if "projection" in snap:  # versions saved before projections existed keep today's
        fresh.projection = {m: cm.to_cents(v) for m, v in snap["projection"].items()}

    def d(v: str | None) -> date | None:
        return date.fromisoformat(v) if v else None

    for s in snap["sources"]:
        sid = UUID(s["id"])
        db.add(
            CostSource(
                id=sid,
                scope_id=scope.id,
                name=s["name"],
                origin=s["origin"],
                expected=cm.to_cents(s["expected"]),
                granted=cm.to_cents(s["granted"]),
                notes=s["notes"],
                incentive_base=cm.to_cents(s["incentive_base"]),
                incentive_pct=s["incentive_pct"],
                incentive_claimed=cm.to_cents(s["incentive_claimed"]),
                bindings=s["bindings"],
            )
        )
        await db.flush()
        for x in s["dates"]:
            db.add(
                CostDate(
                    id=UUID(x["id"]),
                    source_id=sid,
                    label=x["label"],
                    start=d(x["start"]),
                    date=date.fromisoformat(x["date"]),
                )
            )
            await db.flush()
            for r in x["requirements"]:
                db.add(
                    CostRequirement(
                        id=UUID(r["id"]),
                        date_id=UUID(x["id"]),
                        kind=r["kind"],
                        target_id=r["target_id"],
                        status=r["status"],
                        depends_on=UUID(r["depends_on"]) if r["depends_on"] else None,
                    )
                )
    for i in snap["items"]:
        iid = UUID(i["id"])
        db.add(
            CostItem(
                id=iid,
                scope_id=scope.id,
                name=i["name"],
                type=i["type"],
                start=date.fromisoformat(i["start"]),
                end=d(i["end"]),
                amount=cm.to_cents(i["amount"]),
                monthly=cm.to_cents(i["monthly"]),
                paid=i["paid"],
                description=i["description"],
                tags=i["tags"],
                task_id=i["task_id"],
                entities=list(i.get("entities", [])),
            )
        )
        await db.flush()
        for e in i["eventualities"]:
            db.add(
                CostEventuality(
                    id=UUID(e["id"]),
                    item_id=iid,
                    delta=cm.to_cents(e["delta"]),
                    date=d(e["date"]),
                    reason=e["reason"],
                )
            )
        await db.flush()
        for f in i.get("files", []):
            db.add(
                CostAttachment(
                    id=UUID(f["id"]),
                    item_id=iid,
                    eventuality_id=UUID(f["eventuality_id"]) if f["eventuality_id"] else None,
                    name=f["name"],
                    file=f["file"],
                    mime=f["mime"],
                    size=f["size"],
                )
            )
    await db.flush()


def new_id() -> UUID:
    return uuid.uuid4()


def forget_rows(db: AsyncSession, *models: type[Any]) -> None:
    """Drop rows removed by a bulk DELETE from the session, so their ids can be inserted again."""
    for obj in list(db):
        if isinstance(obj, models):
            db.expunge(obj)
