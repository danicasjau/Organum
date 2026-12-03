"""Minimum level (account power) for creating and modifying entities and tasks, per project.

A role permission alone is not enough for these: the person also needs the power set for the
project (Lead by default). One member can be allowed or denied each one in a project
(ProjectMember.extra_permissions: "allow" / "deny"), whatever their role and power.
"""

from __future__ import annotations

from typing import Any

from sqlalchemy.ext.asyncio import AsyncSession

from app.models.identity import AppSetting
from app.services.resolver import ROLE_POWER

GATES: dict[str, tuple[str, ...]] = {
    "entity.create": ("entity.create",),
    "entity.modify": ("entity.modify",),
    "task.modify": (
        "task.create",
        "task.delete",
        "task.edit_fields",
        "task.edit_schedule",
        "task.assign",
        "task.dependencies",
    ),
}
DEFAULT_FLOOR = ROLE_POWER["lead"]


def _key(project_uuid: str) -> str:
    return f"perm_floors:{project_uuid}"


async def load_floors(app_db: AsyncSession, project_uuid: str) -> dict[str, int]:
    row = await app_db.get(AppSetting, _key(project_uuid))
    stored: dict[str, Any] = row.value if row is not None and isinstance(row.value, dict) else {}
    return {
        gate: int(stored[gate]) if isinstance(stored.get(gate), int) else DEFAULT_FLOOR
        for gate in GATES
    }


async def save_floors(app_db: AsyncSession, project_uuid: str, floors: dict[str, int]) -> None:
    clean = {gate: max(0, min(100, int(floors[gate]))) for gate in GATES if gate in floors}
    row = await app_db.get(AppSetting, _key(project_uuid))
    if row is None:
        current = await load_floors(app_db, project_uuid)
        app_db.add(AppSetting(key=_key(project_uuid), value={**current, **clean}))
    else:
        row.value = {**(row.value if isinstance(row.value, dict) else {}), **clean}


def apply_floors(
    permissions: dict[str, str],
    capacity_permissions: dict[str, set[str]],
    *,
    power: int,
    floors: dict[str, int],
    overrides: dict[str, str],
) -> None:
    """Remove the gated permissions the person may not use here (in place).

    "allow" lets the person through whatever their power; for entities it also gives the
    permission itself. "deny" always removes it.
    """
    for gate, keys in GATES.items():
        choice = overrides.get(gate)
        if choice == "allow":
            if gate.startswith("entity."):
                for key in keys:
                    permissions[key] = "all"
            continue
        if choice == "deny" or power < floors.get(gate, DEFAULT_FLOOR):
            for key in keys:
                permissions[key] = "none"
            for granted in capacity_permissions.values():
                granted.difference_update(keys)
