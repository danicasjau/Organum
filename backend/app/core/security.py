from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Annotated
from urllib.parse import urlparse
from uuid import UUID

from fastapi import Depends, Request
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_app_db, get_project_registry, get_settings_dep
from app.core.errors import AppError, NotFoundError
from app.core.project_registry import ProjectRegistry
from app.core.settings import Settings
from app.models.identity import Account, AccountSession
from app.models.project_db import ProjectMeta
from app.services.auth_service import (
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    constant_time_equal,
    hash_session_token,
    parse_session_cookie,
)
from app.services.identity_service import (
    accessible_projects,
    can_access_project,
    capabilities_for,
    ensure_local_user,
    get_member,
    get_setting,
    is_super,
    member_capabilities,
)
from app.services.launcher_service import is_loopback_client
from app.services.permission_floors import apply_floors, load_floors
from app.services.permissions import (
    WRITE_PERMISSION_KEYS,
    AuthContext,
    load_user_permissions_bundle,
)
from app.services.resolver import EDIT, HIDDEN
from app.services.visibility import load_entity_levels

_NOTIFY_SCOPES = frozenset({"none", "involved", "connected"})
_MUTATING_METHODS: frozenset[str] = frozenset({"POST", "PUT", "PATCH", "DELETE"})


def _ensure_utc(dt: datetime) -> datetime:
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def check_origin(request: Request, settings: Settings) -> None:
    """Validate Origin header (if present) on all mutating HTTP requests."""
    if request.method not in _MUTATING_METHODS:
        return
    origin = request.headers.get("origin")
    if not origin:
        return
    parsed = urlparse(origin)
    if not parsed.scheme or not parsed.netloc:
        raise AppError("forbidden", "Invalid Origin header", status_code=403)
    normalized = f"{parsed.scheme.lower()}://{parsed.netloc.lower()}"

    allowed = {o.rstrip("/").lower() for o in settings.cors_origins}
    req_host = request.url.hostname
    req_port = request.url.port
    req_scheme = request.url.scheme.lower()
    if req_host:
        netloc = f"{req_host}:{req_port}" if req_port else req_host
        allowed.add(f"{req_scheme}://{netloc.lower()}")
    if normalized in allowed:
        return
    # Allow loopback origin <-> loopback server (e.g. Vite proxy on different port)
    if parsed.hostname and is_loopback_client(parsed.hostname) and is_loopback_client(req_host):
        return
    raise AppError("forbidden", "Cross-origin request rejected", status_code=403)


def check_csrf(request: Request, session: AccountSession) -> None:
    """Enforce double-submit CSRF token header matching cookie and session on mutating calls."""
    if request.method not in _MUTATING_METHODS:
        return
    cookie_csrf = request.cookies.get(CSRF_COOKIE_NAME)
    header_csrf = request.headers.get("x-csrf-token")
    if not cookie_csrf or not header_csrf:
        raise AppError("csrf_failed", "Missing CSRF token", status_code=403)
    if not constant_time_equal(cookie_csrf, header_csrf) or not constant_time_equal(
        header_csrf, session.csrf_token
    ):
        raise AppError("csrf_failed", "Invalid CSRF token", status_code=403)


async def resolve_account(
    request: Request, app_db: AsyncSession, settings: Settings, *, allow_must_change: bool = False
) -> tuple[Account, AccountSession] | None:
    """Validate the session cookie, CSRF and Origin. Independent from any project."""
    check_origin(request, settings)
    parsed = parse_session_cookie(request.cookies.get(SESSION_COOKIE_NAME))
    if parsed is None:
        return None
    sess = (
        await app_db.execute(
            select(AccountSession).where(AccountSession.token_hash == hash_session_token(parsed[1]))
        )
    ).scalar_one_or_none()
    if sess is None or sess.revoked_at is not None:
        return None
    now = datetime.now(UTC)
    last_seen = _ensure_utc(sess.last_seen_at)
    idle = not sess.remember and (now - last_seen) > timedelta(hours=settings.session_idle_hours)
    if now >= _ensure_utc(sess.expires_at) or idle:
        sess.revoked_at = now
        await app_db.commit()
        return None
    account = await app_db.get(Account, sess.account_id)
    if account is None or not account.active:
        return None
    check_csrf(request, sess)
    if (now - last_seen) > timedelta(seconds=60):
        sess.last_seen_at = now
        await app_db.commit()
    if not allow_must_change and account.must_change_password:
        raise AppError(
            "password_change_required",
            "You must change your initial or temporary password before continuing",
            status_code=403,
        )
    return account, sess


async def build_auth_context(
    app_db: AsyncSession,
    registry: ProjectRegistry,
    account: Account,
    sess: AccountSession,
    project_uuid: str,
) -> AuthContext:
    """Security context of an account inside one project; 404 when it has no access."""
    if not await can_access_project(app_db, account, project_uuid):
        raise NotFoundError("project", project_uuid)
    ctx = await registry.get_project(project_uuid, app_db)
    member = await get_member(app_db, project_uuid, account.id)
    async with ctx.session_factory() as db:
        user = await ensure_local_user(db, account, member)
        await db.commit()
        meta = (
            await db.execute(select(ProjectMeta).where(ProjectMeta.uuid == project_uuid))
        ).scalar_one_or_none()
        role, perms, caps, comp_depts, user_depts, my_caps = await load_user_permissions_bundle(
            db, user
        )
        if not is_super(account.role):
            apply_floors(
                perms,
                caps,
                power=account.power,
                floors=await load_floors(app_db, project_uuid),
                overrides=dict(member.extra_permissions or {}) if member else {},
            )
        capabilities = await member_capabilities(app_db, account, member)
        levels, hidden_folders = await load_entity_levels(
            db, app_db, project_uuid, account, role.name, capabilities
        )
        return AuthContext(
            user=user,
            role=role,
            project_uuid=project_uuid,
            project_status=meta.status if meta is not None else "active",
            session=sess,
            permissions=perms,
            capacity_permissions=caps,
            user_company_dept_ids=comp_depts,
            user_dept_ids=user_depts,
            my_task_capacities=my_caps,
            account=account,
            capabilities=capabilities,
            entity_levels=levels,
            hidden_folders=hidden_folders,
            drag_power_min=int(await get_setting(app_db, "power.drag_dates") or 0),
        )


async def _resolve_auth_from_cookie(
    request: Request,
    app_db: AsyncSession,
    registry: ProjectRegistry,
    settings: Settings,
    *,
    allow_must_change: bool = False,
) -> AuthContext | None:
    resolved = await resolve_account(
        request, app_db, settings, allow_must_change=allow_must_change
    )
    if resolved is None:
        return None
    account, sess = resolved
    target = request.path_params.get("project_uuid")
    if target is None:
        target = sess.project_uuid or account.last_project_uuid
        if target is None or not await can_access_project(app_db, account, target):
            projects = await accessible_projects(app_db, account)
            if not projects:
                raise AppError(
                    "no_project", "You are not a member of any project", status_code=403
                )
            target = projects[0].uuid
    auth = await build_auth_context(app_db, registry, account, sess, target)
    # Read by the ORM filter in services.visibility for every query of this request.
    request.state.hidden_entity_ids = {
        eid for eid, level in auth.entity_levels.items() if level == HIDDEN
    }
    request.state.account_id = account.id
    wanted = request.headers.get("x-notify", "involved")
    request.state.notify_scope = wanted if wanted in _NOTIFY_SCOPES else "involved"
    _enforce_entity_level(request, auth)
    return auth


def _enforce_entity_level(request: Request, auth: AuthContext) -> None:
    """Grants on one entity also bind writes addressed by entity id in the URL."""
    raw = request.path_params.get("entity_id")
    if raw is None or auth.is_super or request.method not in _MUTATING_METHODS:
        return
    try:
        level = auth.entity_levels.get(UUID(str(raw)))
    except ValueError:
        return
    if level == HIDDEN:
        raise NotFoundError("entity", str(raw))
    if level is not None and level < EDIT:
        raise AppError("forbidden", "This entity is read-only for you", status_code=403)


async def get_optional_auth(
    request: Request,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AuthContext | None:
    return await _resolve_auth_from_cookie(request, app_db, registry, settings)


async def get_current_auth(
    request: Request,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AuthContext:
    auth = await _resolve_auth_from_cookie(request, app_db, registry, settings)
    if auth is None:
        raise AppError("unauthorized", "Authentication required", status_code=401)
    return auth


async def get_current_auth_allow_password_change(
    request: Request,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AuthContext:
    auth = await _resolve_auth_from_cookie(
        request, app_db, registry, settings, allow_must_change=True
    )
    if auth is None:
        raise AppError("unauthorized", "Authentication required", status_code=401)
    return auth


async def get_project_auth(
    project_uuid: str,
    auth: Annotated[AuthContext, Depends(get_current_auth)],
) -> AuthContext:
    if auth.project_uuid != project_uuid:
        raise AppError(
            "unauthorized",
            "Session is not valid for this project; sign in to this project first",
            status_code=401,
        )
    return auth


async def get_project_auth_allow_password_change(
    project_uuid: str,
    auth: Annotated[AuthContext, Depends(get_current_auth_allow_password_change)],
) -> AuthContext:
    if auth.project_uuid != project_uuid:
        raise AppError(
            "unauthorized",
            "Session is not valid for this project; sign in to this project first",
            status_code=401,
        )
    return auth


def require(permission_key: str, *, write: bool = False) -> Callable[..., Awaitable[AuthContext]]:
    """FastAPI dependency factory enforcing role-level scope != 'none' and archive lock."""

    async def _dependency(
        auth: Annotated[AuthContext, Depends(get_project_auth)],
    ) -> AuthContext:
        if (
            (write or permission_key in WRITE_PERMISSION_KEYS)
            and auth.project_status == "archived"
            and not auth.is_super
        ):
            raise AppError(
                "forbidden",
                "Project is archived and read-only for non-administrators",
                status_code=403,
            )
        if not auth.has_any_scope(permission_key):
            raise AppError(
                "forbidden",
                f"Missing required permission '{permission_key}'",
                status_code=403,
            )
        return auth

    return _dependency


async def require_not_archived(auth: AuthContext) -> None:
    if auth.project_status == "archived" and not auth.is_super:
        raise AppError(
            "forbidden",
            "Project is archived and read-only for non-administrators",
            status_code=403,
        )


def client_ip_from_request(request: Request) -> str:
    return request.client.host if request.client and request.client.host else "unknown"


# Backwards-compatible alias type if imported anywhere by legacy code
def require_admin_global() -> Callable[..., Awaitable[AuthContext]]:
    async def _dep(auth: Annotated[AuthContext, Depends(get_current_auth)]) -> AuthContext:
        if not auth.is_super:
            raise AppError("forbidden", "Administrator privileges required", status_code=403)
        return auth

    return _dep


def get_current_user_id(auth: AuthContext) -> UUID:
    return auth.user.id


@dataclass
class AccountAuth:
    """Caller identity for endpoints that are not bound to one project."""

    account: Account
    session: AccountSession
    capabilities: set[str]

    @property
    def is_super(self) -> bool:
        return is_super(self.account.role)

    def need(self, capability: str) -> None:
        if not self.is_super and capability not in self.capabilities:
            raise AppError("forbidden", f"Missing capability '{capability}'", status_code=403)


async def _account_auth(
    request: Request, app_db: AsyncSession, settings: Settings, allow: bool
) -> AccountAuth:
    resolved = await resolve_account(request, app_db, settings, allow_must_change=allow)
    if resolved is None:
        raise AppError("unauthorized", "Authentication required", status_code=401)
    account, sess = resolved
    return AccountAuth(account, sess, await capabilities_for(app_db, account.role))


async def get_account_auth(
    request: Request,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AccountAuth:
    return await _account_auth(request, app_db, settings, False)


async def get_account_auth_allow_password_change(
    request: Request,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AccountAuth:
    return await _account_auth(request, app_db, settings, True)


async def get_super_auth(
    auth: Annotated[AccountAuth, Depends(get_account_auth)],
) -> AccountAuth:
    if not auth.is_super:
        raise AppError(
            "forbidden", "Only Admin and Executive Producer can do this", status_code=403
        )
    return auth
