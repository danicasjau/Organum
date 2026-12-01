"""Placeholder studios, money sources and costs for previewing Cost Control on the demo project.

Only touches the project named "ORGANUM Demo", and refuses when it already has real costs.
Every row says it is a placeholder. Running it again replaces only its own rows.

    uv run python scripts/make_demo_costs.py            add or refresh
    uv run python scripts/make_demo_costs.py --remove   delete the placeholder rows
"""

from __future__ import annotations

import argparse
import asyncio
import sys
from datetime import date
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.settings import Settings
from app.db.app_migrations import upgrade_app_db
from app.db.session import create_engine_and_sessionmaker
from app.models.app_db import KnownProject
from app.models.cost import CostDate, CostEventuality, CostItem, CostScope, CostSource
from app.models.identity import ProjectStudio, Studio
from app.services.cost_math import to_cents
from app.services.cost_service import get_scope

PROJECT = "ORGANUM Demo"
MARK = "Placeholder demo data"
STUDIOS = (("Demo Studio North", "--series-1", 65.0), ("Demo Studio South", "--series-3", 35.0))

# name, origin, expected, granted, incentive base, %, claimed
SOURCES = (
    ("Public film fund", "public", 420_000, 380_000, 380_000, 30, 60_000),
    ("Regional grant", "public", 150_000, 150_000, 0, 0, 0),
    ("Broadcaster pre-sale", "private", 260_000, 210_000, 0, 0, 0),
    ("Private investors", "private", 180_000, 90_000, 90_000, 20, 5_000),
)
# name, type, (year offset, month) start, end, amount or monthly, tag, paid
ITEMS = (
    ("Workstations", "one_time", (0, 1), None, 48_000, "initial investment", True),
    ("Software licences", "limited", (0, 1), (1, 6), 54_000, "bills", False),
    ("Office rent", "periodical", (0, 1), (1, 6), 3_200, "rent", False),
    ("Story team", "periodical", (0, 1), (0, 6), 14_500, "preproduction phase", True),
    ("Animation team", "periodical", (0, 5), (1, 2), 31_000, "production phase", False),
    (
        "Lighting and compositing",
        "periodical",
        (0, 9),
        (1, 4),
        18_500,
        "postproduction phase",
        False,
    ),
    ("Sound mix", "limited", (1, 2), (1, 5), 36_000, "postproduction phase", False),
    ("Production management", "periodical", (0, 1), (1, 6), 8_200, "salaries", False),
    ("Festival campaign", "limited", (1, 3), (1, 6), 42_000, "marketing", False),
)


async def _clear(db: AsyncSession, scope: CostScope) -> None:
    for model, text in ((CostItem, CostItem.description), (CostSource, CostSource.notes)):
        rows = await db.execute(select(model).where(model.scope_id == scope.id, text == MARK))
        for row in rows.scalars():
            await db.delete(row)
    await db.flush()


async def _fill(db: AsyncSession, scope: CostScope, share: float, year: int) -> None:
    def part(v: float) -> int:
        return to_cents(round(v * share / 100))

    scope.total_budget = scope.total_budget or part(1_000_000)
    for i, (name, origin, exp, got, base, pct, claimed) in enumerate(SOURCES):
        src = CostSource(
            scope_id=scope.id,
            name=name,
            origin=origin,
            expected=part(exp),
            granted=part(got),
            notes=MARK,
            incentive_base=part(base),
            incentive_pct=float(pct),
            incentive_claimed=part(claimed),
            bindings=[],
        )
        db.add(src)
        await db.flush()
        start, due = date(year, 2 + i * 2, 1), date(year, 4 + i * 2, 15)
        db.add(CostDate(source_id=src.id, label="Justification", start=start, date=due))
    for name, kind, first, last, amount, tag, paid in ITEMS:
        item = CostItem(
            scope_id=scope.id,
            name=name,
            type=kind,
            start=date(year + first[0], first[1], 1),
            end=date(year + last[0], last[1], 28) if last else None,
            amount=0 if kind == "periodical" else part(amount),
            monthly=part(amount) if kind == "periodical" else 0,
            paid=paid,
            description=MARK,
            tags=[tag],
        )
        db.add(item)
        await db.flush()
        if name == "Animation team":
            db.add(
                CostEventuality(
                    item_id=item.id, delta=part(9_500), date=date(year, 11, 1), reason="Overtime"
                )
            )


async def seed(db: AsyncSession, *, remove: bool = False, year: int | None = None) -> str:
    known = (
        (await db.execute(select(KnownProject).where(KnownProject.name == PROJECT)))
        .scalars()
        .first()
    )
    if known is None:
        return f"No project named '{PROJECT}': nothing was changed."
    scopes = (
        (await db.execute(select(CostScope).where(CostScope.project_uuid == known.uuid)))
        .scalars()
        .all()
    )
    ids = [s.id for s in scopes]
    for model, text in ((CostItem, CostItem.description), (CostSource, CostSource.notes)):
        real = select(model.id).where(model.scope_id.in_(ids), text != MARK).limit(1)
        if not remove and (await db.execute(real)).first() is not None:
            return "The demo project already has costs of its own: nothing was changed."
    for scope in scopes:
        await _clear(db, scope)
    if remove:
        await db.commit()
        return "Placeholder rows removed."
    total = sum(
        s.share_pct
        for s in (
            await db.execute(select(ProjectStudio).where(ProjectStudio.project_uuid == known.uuid))
        ).scalars()
    )
    for name, color, share in STUDIOS:
        studio = (await db.execute(select(Studio).where(Studio.name == name))).scalar_one_or_none()
        if studio is None:
            studio = Studio(name=name, color=color)
            db.add(studio)
            await db.flush()
        if await db.get(ProjectStudio, (known.uuid, studio.id)) is None:
            # Never push an existing split over 100%.
            pct = share if total + share <= 100 else 0.0
            total += pct
            db.add(ProjectStudio(project_uuid=known.uuid, studio_id=studio.id, share_pct=pct))
            await db.flush()
        scope = await get_scope(db, known.uuid, studio.id)
        await _fill(db, scope, share, year or date.today().year)
    await db.commit()
    return f"Placeholder costs added to '{PROJECT}'."


async def main(remove: bool) -> None:
    settings = Settings()
    await asyncio.to_thread(upgrade_app_db, settings.app_db_url)
    engine, sessions = create_engine_and_sessionmaker(settings.app_db_url)
    try:
        async with sessions() as db:
            print(await seed(db, remove=remove))
    finally:
        await engine.dispose()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--remove", action="store_true")
    asyncio.run(main(parser.parse_args().remove))
