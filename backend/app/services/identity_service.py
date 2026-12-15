"""Global accounts: capabilities, project access, local projections and adoption."""

from __future__ import annotations

import hashlib
import secrets
from collections import defaultdict
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.settings import Settings
from app.models.app_db import KnownProject
from app.models.identity import (
    Account,
    AccountSession,
    AppAudit,
    AppSetting,
    CustomRole,
    PermissionGrant,
    ProjectInfo,
    ProjectMember,
    RoleCapability,
)
from app.models.user import Role, User
from app.services.resolver import (
    CAPABILITIES,
    DEFAULT_CAPABILITIES,
    LEVELS,
    SUPER_ROLES,
    SYSTEM_ROLE_LABELS,
    SYSTEM_ROLES,
    Grant,
)

# Local projections never authenticate: this is not a valid argon2 hash.
UNUSABLE_PASSWORD = "!global-account"
DEFAULT_SETTINGS: dict[str, Any] = {}


def is_super(role: str) -> bool:
    return role in SUPER_ROLES


async def audit(
    db: AsyncSession,
    account_id: UUID | None,
    action: str,
    resource_type: str = "",
    resource_id: object = "",
    diff: dict[str, Any] | None = None,
    project_uuid: str | None = None,
) -> None:
    db.add(
        AppAudit(
            account_id=account_id,
            action=action,
            resource_type=resource_type,
            resource_id=str(resource_id),
            diff=diff or {},
            project_uuid=project_uuid,
        )
    )


async def get_setting(db: AsyncSession, key: str) -> Any:
    row = await db.get(AppSetting, key)
    return row.value if row is not None else DEFAULT_SETTINGS.get(key)


async def set_setting(db: AsyncSession, key: str, value: Any) -> None:
    row = await db.get(AppSetting, key)
    if row is None:
        db.add(AppSetting(key=key, value=value))
    else:
        row.value = value


async def capabilities_for(db: AsyncSession, role: str) -> set[str]:
    if role == "admin":
        return set(CAPABILITIES)
    caps = set(DEFAULT_CAPABILITIES.get(role, frozenset({"view"})))
    rows = (
        (await db.execute(select(RoleCapability).where(RoleCapability.role == role)))
        .scalars()
        .all()
    )
    for row in rows:
        if row.allowed:
            caps.add(row.capability)
        else:
            caps.discard(row.capability)
    return caps


async def member_capabilities(
    db: AsyncSession, account: Account, member: ProjectMember | None
) -> set[str]:
    """The role's capabilities (the project role when one is set), then the person's own
    overrides in this project, which always win: "allow" adds, "deny" removes."""
    if is_super(account.role):
        cap = set(CAPABILITIES)
    elif member is not None and member.role_override:
        cap = await capabilities_for(db, member.role_override)
    else:
        cap = await capabilities_for(db, account.role)
    for key, choice in ((member.extra_permissions or {}) if member else {}).items():
        if key not in CAPABILITIES:
            continue
        if choice == "allow":
            cap.add(key)
        elif choice == "deny":
            cap.discard(key)
    return cap


def effective_role(account: Account, member: ProjectMember | None) -> str:
    if is_super(account.role) or member is None or not member.role_override:
        return account.role
    return member.role_override


async def accessible_projects(db: AsyncSession, account: Account) -> list[KnownProject]:
    stmt = select(KnownProject).order_by(KnownProject.name)
    if not is_super(account.role):
        stmt = stmt.join(ProjectMember, ProjectMember.project_uuid == KnownProject.uuid).where(
            ProjectMember.account_id == account.id
        )
    return list((await db.execute(stmt)).scalars().all())


async def get_member(db: AsyncSession, project_uuid: str, account_id: UUID) -> ProjectMember | None:
    return await db.get(ProjectMember, (project_uuid, account_id))


async def can_access_project(db: AsyncSession, account: Account, project_uuid: str) -> bool:
    if await db.get(KnownProject, project_uuid) is None:
        return False
    return is_super(account.role) or await get_member(db, project_uuid, account.id) is not None


async def project_info(db: AsyncSession, project_uuid: str) -> ProjectInfo:
    info = await db.get(ProjectInfo, project_uuid)
    if info is None:
        info = ProjectInfo(
            project_uuid=project_uuid, color=f"--series-{sum(project_uuid.encode()) % 7 + 1}"
        )
        db.add(info)
        await db.flush()
    return info


async def load_grants(db: AsyncSession, project_uuid: str) -> list[Grant]:
    rows = (
        (
            await db.execute(
                select(PermissionGrant).where(PermissionGrant.project_uuid == project_uuid)
            )
        )
        .scalars()
        .all()
    )
    return [
        Grant(
            r.subject_type,
            r.subject_id,
            r.resource_type,
            r.resource_id,
            r.effect,
            LEVELS.get(r.level, 1),
        )
        for r in rows
    ]


# --- sessions -----------------------------------------------------------------------------


def hash_token(raw: str) -> str:
    return hashlib.sha256(raw.encode()).hexdigest()


async def create_session(
    db: AsyncSession,
    account: Account,
    *,
    project_uuid: str | None,
    ip: str | None,
    user_agent: str | None,
    remember: bool,
    settings: Settings,
) -> tuple[AccountSession, str]:
    raw = secrets.token_urlsafe(32)
    days = settings.remember_me_days if remember else settings.session_absolute_days
    sess = AccountSession(
        account_id=account.id,
        token_hash=hash_token(raw),
        csrf_token=secrets.token_urlsafe(32),
        project_uuid=project_uuid,
        ip=ip,
        user_agent=(user_agent or "")[:256] or None,
        remember=remember,
        expires_at=datetime.now(UTC) + timedelta(days=days),
    )
    db.add(sess)
    await db.flush()
    return sess, raw


async def revoke_sessions(db: AsyncSession, account_id: UUID) -> None:
    await db.execute(
        update(AccountSession)
        .where(AccountSession.account_id == account_id, AccountSession.revoked_at.is_(None))
        .values(revoked_at=datetime.now(UTC))
    )


# --- local projections --------------------------------------------------------------------


async def _local_role(db: AsyncSession, name: str) -> Role:
    role = (await db.execute(select(Role).where(Role.name == name))).scalar_one_or_none()
    if role is None and name not in SYSTEM_ROLES:
        # A custom role reaches this project for the first time: it starts with no permission
        # (absent rows mean "none"); Admins fill its column in the project's role matrix.
        role = Role(name=name, label=name.replace("_", " ").title(), is_system=False)
        db.add(role)
        await db.flush()
    if role is None:
        role = (await db.execute(select(Role).where(Role.name == "artist"))).scalar_one()
    return role


# --- roles ------------------------------------------------------------------------------------


async def custom_roles(db: AsyncSession) -> dict[str, str]:
    rows = await db.execute(select(CustomRole).order_by(CustomRole.label))
    return {r.name: r.label for r in rows.scalars()}


async def role_labels(db: AsyncSession) -> dict[str, str]:
    """Every role a person can hold: built-in ones in their order, then custom ones."""
    return {**SYSTEM_ROLE_LABELS, **await custom_roles(db)}


async def is_valid_role(db: AsyncSession, name: str) -> bool:
    return name in SYSTEM_ROLES or await db.get(CustomRole, name) is not None


async def sync_custom_roles(app_db: AsyncSession, db: AsyncSession) -> None:
    """Make every custom role exist in a project (no permission yet) and keep its label."""
    wanted = await custom_roles(app_db)
    have = {r.name: r for r in (await db.execute(select(Role))).scalars()}
    for name, label in wanted.items():
        role = have.get(name)
        if role is None:
            db.add(Role(name=name, label=label, is_system=False))
        elif role.label != label and not role.is_system:
            role.label = label
    await db.flush()


async def active_admins(db: AsyncSession) -> int:
    return int(
        await db.scalar(
            select(func.count()).where(Account.role == "admin", Account.active.is_(True))
        )
        or 0
    )


async def guard_last_admin(
    db: AsyncSession,
    target: Account,
    *,
    role: str | None = None,
    active: bool | None = None,
    overrides: Mapping[str, str] | None = None,
) -> None:
    """The last active Admin keeps the Admin role, stays active and keeps managing people."""
    if target.role != "admin" or not target.active or await active_admins(db) > 1:
        return
    from app.core.errors import AppError
    from app.services.permissions import LAST_ADMIN_KEYS

    if role is not None and role != "admin":
        raise AppError("last_admin", "The last Admin cannot lose the Admin role", 400)
    if active is False:
        raise AppError("last_admin", "The last Admin cannot be deactivated", 400)
    refused = {k for k, v in (overrides or {}).items() if v == "deny"} & LAST_ADMIN_KEYS
    if refused:
        raise AppError(
            "last_admin",
            f"The last Admin cannot be refused {', '.join(sorted(refused))}",
            400,
        )


async def ensure_local_user(
    db: AsyncSession, account: Account, member: ProjectMember | None
) -> User:
    """Create or refresh the project's `users` row for an account (caller commits)."""
    role = await _local_role(db, effective_role(account, member))
    user = (
        await db.execute(select(User).where(User.username == account.username))
    ).scalar_one_or_none()
    if user is None:
        user = User(
            username=account.username,
            full_name=account.display_name,
            email=account.email,
            password_hash=UNUSABLE_PASSWORD,
            role_id=role.id,
            is_active=account.active,
        )
        db.add(user)
        await db.flush()
    wanted = {
        "full_name": account.display_name,
        "email": account.email,
        "role_id": role.id,
        "is_active": account.active,
        "must_change_password": account.must_change_password,
        "password_hash": UNUSABLE_PASSWORD,
        "has_initial_password": account.has_initial_password,
    }
    for key, value in wanted.items():
        if getattr(user, key) != value:
            setattr(user, key, value)
    return user


async def account_for_local(db: AsyncSession, user: User) -> Account | None:
    return (
        await db.execute(select(Account).where(Account.username == user.username))
    ).scalar_one_or_none()


def _role_order(role: str) -> int:
    """Built-in order (Admin first); unknown roles last. Only used to adopt old folders."""
    return SYSTEM_ROLES.index(role) if role in SYSTEM_ROLES else len(SYSTEM_ROLES)


def _cap_override(account_role: str, local_role: str) -> str | None:
    """A project role read from an old folder may narrow an account, never raise it."""
    if local_role == account_role or is_super(account_role) or is_super(local_role):
        return None
    return local_role if _role_order(local_role) >= _role_order(account_role) else None


async def adopt_projects(app_db: AsyncSession, projects: list[tuple[str, AsyncSession]]) -> None:
    """Turn project-local users into global accounts, once per project.

    Admin everywhere -> global Admin. Admin only in some projects -> Producer, so that nobody
    gains access to projects they could not open before.
    """
    found: dict[str, list[tuple[str, User, str]]] = defaultdict(list)
    for uuid, db in projects:
        info = await project_info(app_db, uuid)
        if info.adopted:
            continue
        rows = (await db.execute(select(User, Role.name).join(Role))).all()
        for user, role_name in rows:
            found[user.username].append((uuid, user, role_name))
        info.adopted = True

    fresh_install = (await app_db.execute(select(Account.id).limit(1))).first() is None
    for username, entries in found.items():
        account = (
            await app_db.execute(select(Account).where(Account.username == username))
        ).scalar_one_or_none()
        if account is None:
            usable = [e for e in entries if e[1].password_hash != UNUSABLE_PASSWORD]
            if not usable:
                continue
            epoch = datetime(1970, 1, 1, tzinfo=UTC)
            _, best, _r = max(
                usable, key=lambda e: (e[1].last_login_at or epoch).replace(tzinfo=UTC)
            )
            role = min((e[2] for e in usable), key=_role_order)
            if is_super(role):
                everywhere = len(entries) == len(projects)
                # A folder opened later can never introduce a new global administrator.
                if not (fresh_install and everywhere and all(is_super(e[2]) for e in entries)):
                    role = "producer"
            account = Account(
                username=username,
                password_hash=best.password_hash,
                display_name=best.full_name,
                email=best.email,
                role=role,
                active=best.is_active,
                must_change_password=best.must_change_password,
                has_initial_password=best.has_initial_password,
                last_login=best.last_login_at,
            )
            app_db.add(account)
            await app_db.flush()
        for uuid, _user, local_role in entries:
            if await get_member(app_db, uuid, account.id) is None:
                app_db.add(
                    ProjectMember(
                        project_uuid=uuid,
                        account_id=account.id,
                        role_override=_cap_override(account.role, local_role),
                        extra_permissions={},
                    )
                )
    await app_db.flush()
