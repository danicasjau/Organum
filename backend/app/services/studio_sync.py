"""Keep each project's `studios` rows (project.db) in step with the global studios linked to it.

Studios are created, renamed and deleted only in the global Studios menu (app.db). A project
holds a copy of every studio linked to it (ProjectStudio) so its own tables (departments,
members, comments, client shares, milestones) can point at it; unlinking deletes the copy and
everything the project kept about that studio.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.identity import ProjectStudio, Studio
from app.models.user import LinkedStudio


async def linked_studios(app_db: AsyncSession, project_uuid: str) -> dict[UUID, Studio]:
    rows = await app_db.execute(
        select(Studio)
        .join(ProjectStudio, ProjectStudio.studio_id == Studio.id)
        .where(ProjectStudio.project_uuid == project_uuid)
    )
    return {s.id: s for s in rows.scalars()}


async def sync_project_studios(app_db: AsyncSession, db: AsyncSession, project_uuid: str) -> bool:
    """Make the project's copies match its links. Returns True when something changed.

    The caller commits `db`.
    """
    wanted = await linked_studios(app_db, project_uuid)
    have = {s.id: s for s in (await db.execute(select(LinkedStudio))).scalars()}
    changed = False
    for sid, gone in have.items():
        if sid not in wanted:
            await db.delete(gone)
            changed = True
    for sid, g in wanted.items():
        local = have.get(sid)
        if local is None:
            db.add(LinkedStudio(id=sid, name=g.name, kind=g.kind, color=g.color))
            changed = True
        elif (local.name, local.kind, local.color) != (g.name, g.kind, g.color):
            local.name, local.kind, local.color = g.name, g.kind, g.color
            changed = True
    if changed:
        await db.flush()
    return changed
