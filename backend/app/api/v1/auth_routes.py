from __future__ import annotations

import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Any

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from pydantic import BaseModel
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_app_db, get_project_registry, get_settings_dep
from app.core.errors import AppError, NotFoundError
from app.core.project_registry import ProjectRegistry
from app.core.security import (
    AccountAuth,
    build_auth_context,
    check_origin,
    client_ip_from_request,
    get_account_auth,
    get_account_auth_allow_password_change,
)
from app.core.settings import Settings
from app.models.app_db import KnownProject
from app.models.identity import Account, AccountSession, AppSetting
from app.schemas.api import (
    AuthMeOut,
    BootstrapInfoOut,
    ChangePasswordRequest,
    InitialSetupRequest,
    LoginRequest,
)
from app.services import identity_service as ids
from app.services import mail_templates, mailer
from app.services.auth_service import (
    SESSION_COOKIE_NAME,
    clear_auth_cookies,
    clear_failed_logins,
    failed_logins,
    hash_password,
    is_locked_out,
    minutes_locked,
    parse_session_cookie,
    record_failed_login,
    set_auth_cookies,
    validate_password,
    verify_dummy_password,
    verify_password,
    write_audit,
)
from app.services.permissions import serialize_auth_payload

global_auth_router = APIRouter(prefix="/auth", tags=["auth"])
project_auth_router = APIRouter(prefix="/auth", tags=["auth"])

_UNKNOWN = "There is no active account with this username"
_ANY = "*"
_ACCOUNT_WIDE_ATTEMPTS = 25


class GlobalLoginRequest(BaseModel):
    username: str
    password: str
    remember: bool = False


class ActiveProjectRequest(BaseModel):
    project_uuid: str


class ForgotPasswordRequest(BaseModel):
    username: str


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str


async def _me(
    app_db: AsyncSession,
    registry: ProjectRegistry,
    account: Account,
    sess: AccountSession,
    project_uuid: str | None,
) -> AuthMeOut:
    projects = await ids.accessible_projects(app_db, account)
    refs = [{"project_uuid": p.uuid, "project_name": p.name} for p in projects]
    allowed = {p.uuid for p in projects}
    candidates = [project_uuid, sess.project_uuid, account.last_project_uuid]
    ordered = [c for c in candidates if c and c in allowed] + [p.uuid for p in projects]
    payload: dict[str, Any] | None = None
    for target in ordered:
        try:
            auth = await build_auth_context(app_db, registry, account, sess, target)
        except AppError:
            continue  # project folder moved or offline: fall through to the next one
        payload = serialize_auth_payload(auth, projects_working_on=refs)
        break
    if payload is None:
        payload = {
            "user": {
                "id": str(account.id),
                "username": account.username,
                "full_name": account.display_name,
                "email": account.email,
                "role_id": str(account.id),
                "role_name": account.role,
                "role_label": account.role,
                "company_id": None,
                "avatar_file": None,
                "daily_capacity_hours": 8.0,
                "timezone": "UTC",
                "is_active": True,
                "must_change_password": account.must_change_password,
                "department_ids": [],
                "projects_working_on": [],
            },
            "project_uuid": "",
            "project_status": "active",
            "permissions": {},
            "capacity_permissions": {},
            "capabilities": sorted(await ids.capabilities_for(app_db, account.role)),
        }
    payload["account_id"] = str(account.id)
    payload["power"] = account.power
    payload["is_super"] = ids.is_super(account.role)
    payload["studio_id"] = str(account.studio_id) if account.studio_id else None
    return AuthMeOut.model_validate(payload)


async def _audit_local(
    app_db: AsyncSession,
    registry: ProjectRegistry,
    project_uuid: str | None,
    action: str,
    username: str,
    ip: str,
    detail: dict[str, Any] | None = None,
) -> None:
    """Keep the per-project audit page complete for sign-ins that name a project."""
    if project_uuid is None:
        return
    try:
        ctx = await registry.get_project(project_uuid, app_db)
    except AppError:
        return
    async with ctx.session_factory() as db:
        await write_audit(
            db,
            user_id=None,
            action=action,
            target_type="user",
            target_id=username,
            ip=ip,
            detail=detail,
        )
        await db.commit()


async def _login(
    payload: GlobalLoginRequest,
    project_uuid: str | None,
    request: Request,
    response: Response,
    app_db: AsyncSession,
    registry: ProjectRegistry,
    settings: Settings,
) -> AuthMeOut:
    check_origin(request, settings)
    ip = client_ip_from_request(request)
    username = payload.username.strip()
    if is_locked_out(_ANY, username, ip) or is_locked_out(_ANY, username, _ANY):
        verify_dummy_password(payload.password)
        wait = max(minutes_locked(_ANY, username, ip), minutes_locked(_ANY, username, _ANY))
        raise AppError(
            "account_locked",
            f"Account locked after too many failed attempts. Try again in {wait} min.",
            status_code=401,
            details={"minutes": wait},
        )
    if project_uuid is not None:
        await registry.get_project(project_uuid, app_db)

    account = (
        await app_db.execute(select(Account).where(Account.username == username))
    ).scalar_one_or_none()
    ok = False
    no_access = False
    if account is None or not account.active:
        verify_dummy_password(payload.password)
    else:
        ok = verify_password(account.password_hash, payload.password)
        if ok and project_uuid is not None:
            # Not a member looks exactly like a wrong password.
            ok = await ids.can_access_project(app_db, account, project_uuid)
            no_access = not ok
    if not ok or account is None:
        locked = record_failed_login(
            _ANY,
            username,
            ip,
            max_attempts=settings.lockout_max_attempts,
            lockout_minutes=settings.lockout_minutes,
        )
        # Spreading guesses over many addresses still locks the account.
        record_failed_login(
            _ANY,
            username,
            _ANY,
            max_attempts=_ACCOUNT_WIDE_ATTEMPTS,
            lockout_minutes=settings.lockout_minutes,
        )
        await ids.audit(
            app_db,
            account.id if account else None,
            "auth.login_failed",
            "user",
            username,
            {"ip": ip, "locked": locked},
        )
        await app_db.commit()
        await _audit_local(
            app_db, registry, project_uuid, "auth.login_failed", username, ip, {"locked": locked}
        )
        # Which field is wrong is said on purpose: the sign-in page tells people what to fix.
        if account is None or not account.active:
            raise AppError("unknown_user", _UNKNOWN, status_code=401)
        if no_access:
            raise AppError("no_access", "This account cannot open that project", status_code=401)
        if locked:
            raise AppError(
                "account_locked",
                "Account locked after too many failed attempts. Try again in "
                f"{settings.lockout_minutes} min.",
                status_code=401,
                details={"minutes": settings.lockout_minutes},
            )
        left = settings.lockout_max_attempts - failed_logins(
            _ANY, username, ip, settings.lockout_minutes
        )
        raise AppError(
            "wrong_password",
            f"Incorrect password. {left} attempt{'s' if left != 1 else ''} left before a "
            f"{settings.lockout_minutes}-minute lock.",
            status_code=401,
            details={"attempts_left": left},
        )

    clear_failed_logins(_ANY, username, ip)
    clear_failed_logins(_ANY, username, _ANY)
    await _revoke_cookie(request, app_db)
    account.last_login = datetime.now(UTC)
    if project_uuid is not None:
        account.last_project_uuid = project_uuid
    sess, raw = await ids.create_session(
        app_db,
        account,
        project_uuid=project_uuid or account.last_project_uuid,
        ip=ip,
        user_agent=request.headers.get("user-agent"),
        remember=payload.remember,
        settings=settings,
    )
    await ids.audit(app_db, account.id, "auth.login", "user", account.id, {"ip": ip})
    await app_db.commit()
    await _audit_local(app_db, registry, project_uuid, "auth.login", username, ip)
    set_auth_cookies(
        response,
        raw_token=raw,
        csrf_token=sess.csrf_token,
        settings=settings,
        remember=payload.remember,
    )
    return await _me(app_db, registry, account, sess, project_uuid)


async def _revoke_cookie(request: Request, app_db: AsyncSession) -> None:
    parsed = parse_session_cookie(request.cookies.get(SESSION_COOKIE_NAME))
    if parsed is None:
        return
    sess = (
        await app_db.execute(
            select(AccountSession).where(AccountSession.token_hash == ids.hash_token(parsed[1]))
        )
    ).scalar_one_or_none()
    if sess is not None and sess.revoked_at is None:
        sess.revoked_at = datetime.now(UTC)


async def _logout(
    request: Request,
    response: Response,
    auth: AccountAuth,
    app_db: AsyncSession,
) -> Response:
    await _revoke_cookie(request, app_db)
    await ids.audit(app_db, auth.account.id, "auth.logout", "user", auth.account.id)
    await app_db.commit()
    clear_auth_cookies(response)
    response.status_code = 204
    return response


async def _change_password(
    payload: ChangePasswordRequest,
    project_uuid: str | None,
    request: Request,
    response: Response,
    auth: AccountAuth,
    app_db: AsyncSession,
    registry: ProjectRegistry,
    settings: Settings,
) -> AuthMeOut:
    account = auth.account
    if not payload.current_password or not verify_password(
        account.password_hash, payload.current_password
    ):
        raise AppError("unauthorized", "Current password is incorrect", status_code=400)
    validate_password(payload.new_password, account.username)
    if verify_password(account.password_hash, payload.new_password):
        raise AppError(
            "weak_password",
            "New password must differ from the current password",
            status_code=400,
        )
    account.password_hash = hash_password(payload.new_password)
    account.must_change_password = False
    account.has_initial_password = False
    await ids.revoke_sessions(app_db, account.id)
    ip = client_ip_from_request(request)
    sess, raw = await ids.create_session(
        app_db,
        account,
        project_uuid=project_uuid or auth.session.project_uuid,
        ip=ip,
        user_agent=request.headers.get("user-agent"),
        remember=auth.session.remember,
        settings=settings,
    )
    await ids.audit(app_db, account.id, "auth.password_changed", "user", account.id)
    await app_db.commit()
    await _audit_local(
        app_db, registry, project_uuid, "auth.password_changed", account.username, ip
    )
    set_auth_cookies(
        response,
        raw_token=raw,
        csrf_token=sess.csrf_token,
        settings=settings,
        remember=sess.remember,
    )
    return await _me(app_db, registry, account, sess, project_uuid)


async def _has_valid_projects(app_db: AsyncSession) -> bool:
    rows = (await app_db.execute(select(KnownProject.path))).scalars().all()
    return any((Path(p) / "00_Pipeline" / "project.json").is_file() for p in rows)


@global_auth_router.get("/bootstrap", response_model=BootstrapInfoOut)
async def auth_bootstrap_info(
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
) -> BootstrapInfoOut:
    """``setup_required`` while no administrator exists; ``bootstrap_allowed`` while no project."""
    allowed = not await _has_valid_projects(app_db)
    has_accounts = (await app_db.execute(select(Account.id).limit(1))).first() is not None
    return BootstrapInfoOut(bootstrap_allowed=allowed, setup_required=not has_accounts)


@global_auth_router.post("/setup", response_model=AuthMeOut, status_code=201)
async def create_initial_account(
    payload: InitialSetupRequest,
    request: Request,
    response: Response,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AuthMeOut:
    """Create the first administrator, with the password the user typed, and sign them in.

    Only possible once: while the installation has no account and no project.
    """
    check_origin(request, settings)
    username = payload.username.strip()
    if len(username) < 2 or len(username) > 64 or " " in username:
        raise AppError(
            "invalid_username", "Username must be 2-64 characters without spaces", status_code=400
        )
    display_name = (payload.display_name or "").strip() or username
    if len(display_name) > 128:
        raise AppError("invalid_name", "Name must not exceed 128 characters", status_code=400)
    validate_password(payload.password, username)

    has_accounts = (await app_db.execute(select(Account.id).limit(1))).first() is not None
    setup_marker = await app_db.get(AppSetting, "initial_setup_complete")
    if has_accounts or setup_marker is not None or await _has_valid_projects(app_db):
        raise AppError("setup_complete", "Initial account setup is no longer available", 409)

    account = Account(
        username=username,
        password_hash=hash_password(payload.password),
        display_name=display_name,
        role="admin",
        power=100,
        active=True,
        must_change_password=False,
        has_initial_password=False,
    )
    app_db.add(AppSetting(key="initial_setup_complete", value=True))
    app_db.add(account)
    try:
        await app_db.flush()
    except IntegrityError as exc:
        await app_db.rollback()
        raise AppError(
            "setup_complete", "Initial account setup is no longer available", 409
        ) from exc
    ip = client_ip_from_request(request)
    account.last_login = datetime.now(UTC)
    sess, raw = await ids.create_session(
        app_db,
        account,
        project_uuid=None,
        ip=ip,
        user_agent=request.headers.get("user-agent"),
        remember=False,
        settings=settings,
    )
    await ids.audit(app_db, account.id, "auth.initial_setup", "user", account.id, {"ip": ip})
    await app_db.commit()
    set_auth_cookies(response, raw_token=raw, csrf_token=sess.csrf_token, settings=settings)
    return await _me(app_db, registry, account, sess, None)


@global_auth_router.post("/login", response_model=AuthMeOut)
async def login_global(
    payload: GlobalLoginRequest,
    request: Request,
    response: Response,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AuthMeOut:
    return await _login(payload, None, request, response, app_db, registry, settings)


@project_auth_router.post("/login", response_model=AuthMeOut)
async def login(
    project_uuid: str,
    payload: LoginRequest,
    request: Request,
    response: Response,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AuthMeOut:
    if payload.project_uuid and payload.project_uuid != project_uuid:
        raise AppError("invalid_request", "Project mismatch on login", status_code=400)
    body = GlobalLoginRequest(username=payload.username, password=payload.password)
    return await _login(body, project_uuid, request, response, app_db, registry, settings)


@global_auth_router.get("/me", response_model=AuthMeOut)
async def auth_me_global(
    auth: Annotated[AccountAuth, Depends(get_account_auth_allow_password_change)],
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
) -> AuthMeOut:
    return await _me(app_db, registry, auth.account, auth.session, None)


@project_auth_router.get("/me", response_model=AuthMeOut)
async def auth_me_project(
    project_uuid: str,
    auth: Annotated[AccountAuth, Depends(get_account_auth_allow_password_change)],
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
) -> AuthMeOut:
    if not await ids.can_access_project(app_db, auth.account, project_uuid):
        raise NotFoundError("project", project_uuid)
    return await _me(app_db, registry, auth.account, auth.session, project_uuid)


@global_auth_router.put("/active-project", response_model=AuthMeOut)
async def set_active_project(
    payload: ActiveProjectRequest,
    auth: Annotated[AccountAuth, Depends(get_account_auth)],
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
) -> AuthMeOut:
    """Remember the active project on the session and on the account."""
    if not await ids.can_access_project(app_db, auth.account, payload.project_uuid):
        raise NotFoundError("project", payload.project_uuid)
    await registry.get_project(payload.project_uuid, app_db)
    auth.session.project_uuid = payload.project_uuid
    auth.account.last_project_uuid = payload.project_uuid
    await app_db.commit()
    return await _me(app_db, registry, auth.account, auth.session, payload.project_uuid)


@global_auth_router.post("/logout", status_code=204)
async def logout_global(
    request: Request,
    response: Response,
    auth: Annotated[AccountAuth, Depends(get_account_auth_allow_password_change)],
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
) -> Response:
    return await _logout(request, response, auth, app_db)


@project_auth_router.post("/logout", status_code=204)
async def logout(
    project_uuid: str,
    request: Request,
    response: Response,
    auth: Annotated[AccountAuth, Depends(get_account_auth_allow_password_change)],
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
) -> Response:
    return await _logout(request, response, auth, app_db)


@global_auth_router.post("/change-password", response_model=AuthMeOut)
async def change_password_global(
    payload: ChangePasswordRequest,
    request: Request,
    response: Response,
    auth: Annotated[AccountAuth, Depends(get_account_auth_allow_password_change)],
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AuthMeOut:
    return await _change_password(
        payload, None, request, response, auth, app_db, registry, settings
    )


@project_auth_router.post("/change-password", response_model=AuthMeOut)
async def change_password(
    project_uuid: str,
    payload: ChangePasswordRequest,
    request: Request,
    response: Response,
    auth: Annotated[AccountAuth, Depends(get_account_auth_allow_password_change)],
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    registry: Annotated[ProjectRegistry, Depends(get_project_registry)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> AuthMeOut:
    return await _change_password(
        payload, project_uuid, request, response, auth, app_db, registry, settings
    )


@global_auth_router.post("/forgot-password", status_code=204)
async def forgot_password(
    payload: ForgotPasswordRequest,
    request: Request,
    background: BackgroundTasks,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> Response:
    """Always 204, so the answer never reveals whether an account exists."""
    check_origin(request, settings)
    ip = client_ip_from_request(request)
    if is_locked_out("forgot", payload.username, ip):
        return Response(status_code=204)
    record_failed_login("forgot", payload.username, ip, max_attempts=3, lockout_minutes=15)
    smtp = await mailer.load_config(app_db)
    account = (
        await app_db.execute(select(Account).where(Account.username == payload.username.strip()))
    ).scalar_one_or_none()
    if smtp is not None and account is not None and account.active and account.email:
        token = secrets.token_urlsafe(32)
        account.reset_token_hash = ids.hash_token(token)
        account.reset_expires_at = datetime.now(UTC) + timedelta(hours=1)
        await ids.audit(app_db, account.id, "auth.reset_requested", "user", account.id, {"ip": ip})
        await app_db.commit()
        # The link base comes from settings, never from the Host header.
        link = f"{settings.public_url.rstrip('/')}/login?reset={token}"
        plain, html = mail_templates.render(
            title="Password reset",
            text="Use the button within one hour to set a new password.\n\n"
            "If you did not ask for it, ignore this message.",
            button="Set a new password",
            link=link,
        )
        background.add_task(
            mailer.send_quietly, smtp, account.email, "ORGANUM password reset", plain, html
        )
    return Response(status_code=204)


@global_auth_router.post("/reset-password", status_code=204)
async def reset_password(
    payload: ResetPasswordRequest,
    request: Request,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> Response:
    check_origin(request, settings)
    account = (
        await app_db.execute(
            select(Account).where(Account.reset_token_hash == ids.hash_token(payload.token))
        )
    ).scalar_one_or_none()
    expires = account.reset_expires_at if account else None
    if (
        account is None
        or not account.active
        or expires is None
        or expires.replace(tzinfo=UTC) < datetime.now(UTC)
    ):
        raise AppError("invalid_token", "This reset link is invalid or expired", status_code=400)
    validate_password(payload.new_password, account.username)
    account.password_hash = hash_password(payload.new_password)
    account.reset_token_hash = None
    account.reset_expires_at = None
    account.must_change_password = False
    account.has_initial_password = False
    await ids.revoke_sessions(app_db, account.id)
    await ids.audit(app_db, account.id, "auth.password_reset_by_email", "user", account.id)
    await app_db.commit()
    return Response(status_code=204)
