"""Pure permission resolution: no I/O, so every rule is unit-testable.

Order: explicit deny > explicit allow > project role override > role default. Grants never exceed
the role's level cap; Admin and Executive Producer bypass everything. Who may edit whom follows
the roles (see `can_edit_account`).
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from dataclasses import dataclass

HIDDEN, VIEW, COMMENT, EDIT, ADMIN = range(5)
LEVELS: dict[str, int] = {"view": VIEW, "comment": COMMENT, "edit": EDIT, "admin": ADMIN}
SUPER_ROLES = frozenset({"admin", "executive_producer"})

# Built-in roles, in the order lists show them. Admins add their own (identity.CustomRole).
SYSTEM_ROLES: tuple[str, ...] = (
    "admin",
    "executive_producer",
    "producer",
    "director",
    "supervisor",
    "lead",
    "writer",
    "artist",
    "external",
    "client",
)
SYSTEM_ROLE_LABELS: dict[str, str] = {
    "admin": "Admin",
    "executive_producer": "Executive Producer",
    "producer": "Producer",
    "director": "Director",
    "supervisor": "Supervisor",
    "lead": "Lead",
    "writer": "Guionista",
    "artist": "Artist",
    "external": "External",
    "client": "Client",
}

CAPABILITIES: tuple[str, ...] = (
    "view",
    "comment",
    "edit",
    "project.settings",
    "project.cover",
    "user.manage",
    "folder.permissions",
    "cost.view",
    "cost.edit",
    "share.create",
    "schedule.drag",
)
_ALL = frozenset(CAPABILITIES)
_BASE = frozenset({"view", "comment", "edit", "share.create"})
DEFAULT_CAPABILITIES: dict[str, frozenset[str]] = {
    "admin": _ALL,
    "executive_producer": _ALL,
    "producer": _ALL - {"project.settings"},
    "director": _BASE | {"schedule.drag"},
    "supervisor": _BASE | {"schedule.drag"},
    "lead": _BASE | {"schedule.drag"},
    "writer": _BASE,
    "artist": _BASE,
    "external": frozenset({"view", "comment"}),
    "client": frozenset({"view", "comment"}),
}


@dataclass(frozen=True)
class Grant:
    subject_type: str
    subject_id: str
    resource_type: str
    resource_id: str
    effect: str
    level: int = VIEW


@dataclass(frozen=True)
class Subject:
    account_id: str
    role: str  # effective role inside the project
    is_super: bool = False


@dataclass(frozen=True)
class Node:
    """One step of the resource chain, outermost folder first."""

    resource_type: str
    resource_id: str
    restricted: bool = False


def level_cap(capabilities: Iterable[str]) -> int:
    caps = set(capabilities)
    if "folder.permissions" in caps:
        return ADMIN
    for name, level in (("edit", EDIT), ("comment", COMMENT), ("view", VIEW)):
        if name in caps:
            return level
    return HIDDEN


def _applies(g: Grant, s: Subject) -> bool:
    return g.subject_id == (s.account_id if g.subject_type == "user" else s.role)


def resolve(subject: Subject, chain: Sequence[Node], grants: Iterable[Grant], cap: int) -> int:
    """Effective level of `subject` on the last node of `chain`."""
    if subject.is_super:
        return ADMIN
    keys = {(n.resource_type, n.resource_id) for n in chain}
    mine = [g for g in grants if (g.resource_type, g.resource_id) in keys and _applies(g, subject)]
    if any(g.effect == "deny" for g in mine):
        return HIDDEN
    # A restricted node must be opened at or below itself: an allow on a parent folder does not
    # reveal a restricted child.
    for i, node in enumerate(chain):
        if node.restricted:
            inner = {(n.resource_type, n.resource_id) for n in chain[i:]}
            if not any((g.resource_type, g.resource_id) in inner for g in mine):
                return HIDDEN
    for node in reversed(chain):
        key = (node.resource_type, node.resource_id)
        here = [g for g in mine if (g.resource_type, g.resource_id) == key]
        if here:
            # Two allows on the same item (role and person): the wider one wins.
            return min(cap, max(g.level for g in here))
    return cap


def can_edit_account(actor_id: str, actor_role: str, target_id: str, target_role: str) -> bool:
    """Admins edit anyone, themselves included. Others never edit Admins or Executive Producers,
    nor their own account (the caller still needs `user.manage`)."""
    if actor_role == "admin":
        return True
    if actor_id == target_id:
        return False
    return target_role not in SUPER_ROLES


def can_assign_role(actor_role: str, role: str) -> bool:
    """Only an Admin gives the Admin or Executive Producer role."""
    return role not in SUPER_ROLES or actor_role == "admin"
