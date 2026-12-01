"""Global accounts: capabilities, project access, local projections and adoption."""

from __future__ import annotations

import hashlib
import secrets
from collections import defaultdict
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.settings import Settings
from app.models.app_db import KnownProject
from app.models.identity import (
    Account,
    AccountSession,
    AppAudit,
    AppSetting,
    DefaultListItem,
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
    ROLE_POWER,
    SUPER_ROLES,
    Grant,
)

# Local projections never authenticate: this is not a valid argon2 hash.
UNUSABLE_PASSWORD = "!global-account"
DEFAULT_SETTINGS: dict[str, Any] = {"power.drag_dates": 50}


async def default_departments(db: AsyncSession) -> list[str]:
    rows = await db.execute(
        select(DefaultListItem.name)
        .where(DefaultListItem.kind == "department")
        .order_by(DefaultListItem.sort_order)
    )
    return list(rows.scalars())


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
    """Role cap, then per-project removals. Project settings never add beyond the role cap."""
    if is_super(account.role):
        return set(CAPABILITIES)
    cap = await capabilities_for(db, account.role)
    if member is None:
        return cap
    if member.role_override:
        cap &= await capabilities_for(db, member.role_override)
    denied = {k for k, v in (member.extra_permissions or {}).items() if v == "deny"}
    return cap - denied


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
            r.author_power,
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
    if role is None:
        role = (await db.execute(select(Role).where(Role.name == "artist"))).scalar_one()
    return role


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


def _cap_override(account_role: str, local_role: str) -> str | None:
    """A project role read from a folder may narrow an account, never raise it."""
    if local_role == account_role or is_super(account_role) or is_super(local_role):
        return None
    below = ROLE_POWER.get(local_role, 0) <= ROLE_POWER.get(account_role, 0)
    return local_role if below else None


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
            role = max((e[2] for e in usable), key=lambda r: ROLE_POWER.get(r, 30))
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
                power=ROLE_POWER.get(role, 30),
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


async def seed_accounts(app_db: AsyncSession, project_uuid: str, db: AsyncSession) -> None:
    """Demo/seed scripts only: trust the roles written by the script, including Admin."""
    for user, role in (await db.execute(select(User, Role.name).join(Role))).all():
        if user.password_hash == UNUSABLE_PASSWORD or await account_for_local(app_db, user):
            continue
        account = Account(
            username=user.username,
            password_hash=user.password_hash,
            display_name=user.full_name,
            email=user.email,
            role=role,
            power=ROLE_POWER.get(role, 30),
        )
        app_db.add(account)
        await app_db.flush()
        app_db.add(
            ProjectMember(project_uuid=project_uuid, account_id=account.id, extra_permissions={})
        )
    await app_db.flush()
