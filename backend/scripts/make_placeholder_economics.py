"""Placeholder economics (Cost Control) for previewing the cost pages on any project.

Fills each chosen project with money sources, justification dates, costs, a change on one cost and
a saved version, so Financing, Spending, Cash flow, Saves and the executive Cost view have data.
The amounts differ per project but are the same on every run (they come from the project id).

Only placeholder rows are written: every one is marked "Placeholder economics", and running the
script again replaces only those. --remove also sets the budgets back to zero and deletes the
placeholder studios it added. A project that already has costs or sources of its own is left
alone. Projects without production companies get two placeholder studios.

    cd backend
    uv run python scripts/make_placeholder_economics.py                    every active project
    uv run python scripts/make_placeholder_economics.py --project Bernard  one project (repeatable)
    uv run python scripts/make_placeholder_economics.py --budget 2500000   total budget per project
    uv run python scripts/make_placeholder_economics.py --dry-run          show what would happen
    uv run python scripts/make_placeholder_economics.py --remove           delete the placeholders

The cost pages read the database directly: refresh the browser after running it.
"""

from __future__ import annotations

import argparse
import asyncio
import random
import sys
from dataclasses import dataclass
from datetime import date
from pathlib import Path

from sqlalchemy import delete, select
from sqlalchemy.ext.asyncio import AsyncSession

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.settings import Settings
from app.db.app_migrations import upgrade_app_db
from app.db.session import create_engine_and_sessionmaker
from app.models.app_db import KnownProject
from app.models.cost import (
    CostDate,
    CostEventuality,
    CostItem,
    CostScope,
    CostSource,
    CostVersion,
)
from app.models.identity import ProjectInfo, ProjectStudio, Studio
from app.services.cost_math import to_cents
from app.services.cost_service import get_scope, save_version

MARK = "Placeholder economics"
VERSION_LABEL = f"{MARK}: baseline"
PLACEHOLDER_STUDIOS = (
    ("Placeholder Studio A", "--series-2", 60.0),
    ("Placeholder Studio B", "--series-5", 40.0),
)

# name, public or private, share of the budget expected, share of that granted,
# incentive % (0 = none), share of the incentive already claimed
SOURCES = (
    ("Public film fund", "public", 0.34, 0.92, 30, 0.25),
    ("Regional grant", "public", 0.12, 1.00, 0, 0.0),
    ("Broadcaster pre-sale", "private", 0.24, 0.80, 0, 0.0),
    ("Distribution advance", "private", 0.15, 0.55, 0, 0.0),
    ("Private investors", "private", 0.15, 0.50, 20, 0.10),
)

# name, type, start (year offset, month), end, share of the budget, tag, paid
# For periodical costs the share is spread over the months between start and end.
COSTS = (
    ("Workstations and render nodes", "one_time", (0, 1), None, 0.05, "initial investment", True),
    ("Software licences", "limited", (0, 1), (1, 6), 0.05, "bills", False),
    ("Studio rent", "periodical", (0, 1), (1, 6), 0.04, "rent", False),
    ("Script and story team", "periodical", (0, 1), (0, 6), 0.09, "preproduction phase", True),
    ("Design and assets", "periodical", (0, 3), (0, 10), 0.12, "preproduction phase", False),
    ("Animation team", "periodical", (0, 5), (1, 2), 0.26, "production phase", False),
    ("Lighting and compositing", "periodical", (0, 9), (1, 4), 0.14, "postproduction phase", False),
    ("Sound and music", "limited", (1, 2), (1, 5), 0.06, "postproduction phase", False),
    ("Production management", "periodical", (0, 1), (1, 6), 0.08, "salaries", False),
    ("Festival and marketing campaign", "limited", (1, 3), (1, 6), 0.05, "marketing", False),
)


@dataclass
class Plan:
    project: str
    note: str
    studios: list[tuple[str, float]]


def _months(first: tuple[int, int], last: tuple[int, int]) -> int:
    return max(1, (last[0] * 12 + last[1]) - (first[0] * 12 + first[1]) + 1)


async def _placeholder_scopes(db: AsyncSession, project_uuid: str) -> list[CostScope]:
    return list(
        (await db.execute(select(CostScope).where(CostScope.project_uuid == project_uuid)))
        .scalars()
        .all()
    )


async def _has_real_rows(db: AsyncSession, scopes: list[CostScope]) -> bool:
    ids = [s.id for s in scopes]
    if not ids:
        return False
    for model, text in ((CostItem, CostItem.description), (CostSource, CostSource.notes)):
        query = select(model.id).where(model.scope_id.in_(ids), text != MARK).limit(1)
        if (await db.execute(query)).first() is not None:
            return True
    return False


async def _clear(db: AsyncSession, scopes: list[CostScope]) -> None:
    for scope in scopes:
        for model, text in ((CostItem, CostItem.description), (CostSource, CostSource.notes)):
            rows = await db.execute(select(model).where(model.scope_id == scope.id, text == MARK))
            for row in rows.scalars():
                await db.delete(row)
        await db.execute(
            delete(CostVersion).where(
                CostVersion.scope_id == scope.id, CostVersion.label == VERSION_LABEL
            )
        )
    await db.flush()


async def _undo_setup(db: AsyncSession, project_uuid: str, scopes: list[CostScope]) -> None:
    """After the rows are gone: budgets back to zero, placeholder studios unlinked and deleted."""
    names = [name for name, _color, _share in PLACEHOLDER_STUDIOS]
    placeholder = {
        s.id: s for s in (await db.execute(select(Studio).where(Studio.name.in_(names)))).scalars()
    }
    for scope in scopes:
        scope.total_budget = 0
        if scope.studio_id in placeholder:
            await db.execute(delete(CostVersion).where(CostVersion.scope_id == scope.id))
            await db.delete(scope)
    await db.execute(
        delete(ProjectStudio).where(
            ProjectStudio.project_uuid == project_uuid, ProjectStudio.studio_id.in_(placeholder)
        )
    )
    await db.flush()
    for studio in placeholder.values():
        still_used = (
            await db.execute(select(ProjectStudio).where(ProjectStudio.studio_id == studio.id))
        ).first() or (
            await db.execute(select(CostScope.id).where(CostScope.studio_id == studio.id))
        ).first()
        if not still_used:
            await db.delete(studio)
    await db.flush()


async def _studios(db: AsyncSession, project_uuid: str) -> list[tuple[Studio, float]]:
    """The project's own production companies, or two placeholder ones."""
    rows = (
        await db.execute(
            select(ProjectStudio, Studio)
            .join(Studio, Studio.id == ProjectStudio.studio_id)
            .where(ProjectStudio.project_uuid == project_uuid)
        )
    ).all()
    if rows:
        total = sum(ps.share_pct for ps, _ in rows) or 100.0
        return [(st, ps.share_pct * 100 / total if total else 100 / len(rows)) for ps, st in rows]
    out: list[tuple[Studio, float]] = []
    for name, color, share in PLACEHOLDER_STUDIOS:
        studio = (await db.execute(select(Studio).where(Studio.name == name))).scalar_one_or_none()
        if studio is None:
            studio = Studio(name=name, color=color)
            db.add(studio)
            await db.flush()
        db.add(ProjectStudio(project_uuid=project_uuid, studio_id=studio.id, share_pct=share))
        out.append((studio, share))
    await db.flush()
    return out


async def _fill(
    db: AsyncSession, scope: CostScope, rng: random.Random, budget: float, year: int
) -> None:
    def money(v: float) -> int:
        return to_cents(round(v, -2))

    scope.total_budget = money(budget)
    for i, (name, origin, share, granted, pct, claimed) in enumerate(SOURCES):
        expected = budget * share * rng.uniform(0.85, 1.15)
        got = expected * min(1.0, granted * rng.uniform(0.9, 1.1))
        base = got if pct else 0.0
        src = CostSource(
            scope_id=scope.id,
            name=name,
            origin=origin,
            expected=money(expected),
            granted=money(got),
            notes=MARK,
            incentive_base=money(base),
            incentive_pct=float(pct),
            incentive_claimed=money(base * pct / 100 * claimed),
            bindings=[],
        )
        db.add(src)
        await db.flush()
        # One past and one coming justification date, so the alerts show too.
        month = 2 + (i * 2) % 10
        db.add(
            CostDate(
                source_id=src.id,
                label="Interim justification",
                start=date(year, month, 1),
                date=date(year, month, 20),
            )
        )
        db.add(
            CostDate(
                source_id=src.id,
                label="Final justification",
                start=date(year + 1, min(12, month + 3), 1),
                date=date(year + 1, min(12, month + 4), 15),
            )
        )
    for name, kind, first, last, share, tag, paid in COSTS:
        total = budget * share * rng.uniform(0.8, 1.2)
        periodical = kind == "periodical"
        item = CostItem(
            scope_id=scope.id,
            name=name,
            type=kind,
            start=date(year + first[0], first[1], 1),
            end=date(year + last[0], last[1], 28) if last else None,
            amount=0 if periodical else money(total),
            monthly=money(total / _months(first, last)) if periodical and last else 0,
            paid=paid,
            description=MARK,
            tags=[tag],
        )
        db.add(item)
        await db.flush()
        if name == "Animation team":
            db.add(
                CostEventuality(
                    item_id=item.id,
                    delta=money(total * 0.06),
                    date=date(year, 11, 1),
                    reason=f"{MARK}: overtime before delivery",
                )
            )


async def run(
    db: AsyncSession,
    *,
    names: list[str],
    budget: float | None,
    year: int,
    remove: bool,
    dry_run: bool,
) -> list[Plan]:
    query = select(KnownProject).order_by(KnownProject.name)
    projects = list((await db.execute(query)).scalars().all())
    if names:
        wanted = {n.lower() for n in names}
        missing = wanted - {p.name.lower() for p in projects} - {p.uuid for p in projects}
        if missing:
            raise SystemExit(f"No project named: {', '.join(sorted(missing))}")
        projects = [p for p in projects if p.name.lower() in wanted or p.uuid in wanted]
    plans: list[Plan] = []
    for project in projects:
        info = await db.get(ProjectInfo, project.uuid)
        scopes = await _placeholder_scopes(db, project.uuid)
        if not names and info is not None and info.status == "archived":
            plans.append(Plan(project.name, "skipped: archived", []))
            continue
        if await _has_real_rows(db, scopes):
            plans.append(Plan(project.name, "skipped: it has costs of its own", []))
            continue
        await _clear(db, scopes)
        if remove:
            await _undo_setup(db, project.uuid, scopes)
            plans.append(Plan(project.name, "placeholders removed", []))
            continue
        rng = random.Random(project.uuid)
        total = budget or rng.choice((800_000, 1_200_000, 1_800_000, 2_400_000))
        plan = Plan(project.name, f"budget {total:,.0f}", [])
        for studio, share in await _studios(db, project.uuid):
            scope = await get_scope(db, project.uuid, studio.id)
            await _fill(db, scope, rng, total * share / 100, year)
            await db.flush()
            await save_version(db, scope, VERSION_LABEL, None)  # type: ignore[arg-type]
            plan.studios.append((studio.name, share))
        plans.append(plan)
    if dry_run:
        await db.rollback()
    else:
        await db.commit()
    return plans


async def main(args: argparse.Namespace) -> None:
    settings = Settings()
    await asyncio.to_thread(upgrade_app_db, settings.app_db_url)
    engine, sessions = create_engine_and_sessionmaker(settings.app_db_url)
    try:
        async with sessions() as db:
            plans = await run(
                db,
                names=args.project,
                budget=args.budget,
                year=args.year,
                remove=args.remove,
                dry_run=args.dry_run,
            )
    finally:
        await engine.dispose()
    if args.dry_run:
        print("Dry run: nothing was saved.")
    for plan in plans:
        studios = ", ".join(f"{name} {share:.0f}%" for name, share in plan.studios)
        print(f"{plan.project}: {plan.note}" + (f" ({studios})" if studios else ""))
    if not plans:
        print("No projects found.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    parser.add_argument("--project", action="append", default=[], help="name or id (repeatable)")
    parser.add_argument("--budget", type=float, help="total budget of each project")
    parser.add_argument("--year", type=int, default=date.today().year, help="first year")
    parser.add_argument("--remove", action="store_true", help="delete the placeholder rows")
    parser.add_argument("--dry-run", action="store_true", help="show what would happen")
    asyncio.run(main(parser.parse_args()))
