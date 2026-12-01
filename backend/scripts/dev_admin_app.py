"""TEMPORARY, development only: ORGANUM plus a passwordless admin sign-in. See launchadmin.bat.

Nothing in ``app`` imports this module, so a normal launch has no such route. Delete this file
and launchadmin.bat to remove the feature.
"""

from __future__ import annotations

import os
from typing import Annotated, Any

from fastapi import Depends, Request
from fastapi.responses import RedirectResponse
from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm.attributes import set_committed_value

from app.core.deps import get_app_db, get_settings_dep
from app.core.errors import AppError
from app.core.security import client_ip_from_request
from app.core.settings import Settings
from app.main import app
from app.models.identity import Account
from app.services import identity_service as ids
from app.services.auth_service import constant_time_equal, set_auth_cookies
from app.services.launcher_service import is_loopback_client

TOKEN = os.environ.get("ORGANUM_DEV_ADMIN_TOKEN", "")
_cfg: Settings = app.state.settings

if len(TOKEN) < 32:
    raise RuntimeError("Dev admin sign-in: start it through launchadmin.bat")
if _cfg.environment.lower() != "development" or not is_loopback_client(_cfg.bind_host):
    raise RuntimeError("Dev admin sign-in only runs in development on a loopback address")


def _skip_password_change(account: Account, *_: Any) -> None:
    # Only the value in memory: the account's stored flag and password stay as they are.
    if account.username == _cfg.default_user_username:
        set_committed_value(account, "must_change_password", False)


event.listen(Account, "load", _skip_password_change)
event.listen(Account, "refresh", _skip_password_change)


@app.get("/api/v1/dev/admin-login", include_in_schema=False)
async def dev_admin_login(
    token: str,
    request: Request,
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
    settings: Annotated[Settings, Depends(get_settings_dep)],
) -> RedirectResponse:
    # A tunnel or proxy on this machine also looks like loopback, hence the per-launch token.
    ip = client_ip_from_request(request)
    if not is_loopback_client(ip) or not constant_time_equal(token, TOKEN):
        raise AppError("forbidden", "Invalid dev sign-in link", status_code=403)
    account = (
        await app_db.execute(
            select(Account).where(
                Account.username == settings.default_user_username,
                Account.role == "admin",
                Account.active.is_(True),
            )
        )
    ).scalar_one_or_none()
    if account is None:
        # No such account (fresh install): the login page offers the initial setup.
        return RedirectResponse("/login", status_code=303)
    sess, raw = await ids.create_session(
        app_db,
        account,
        project_uuid=account.last_project_uuid,
        ip=ip,
        user_agent=request.headers.get("user-agent"),
        remember=False,
        settings=settings,
    )
    await ids.audit(app_db, account.id, "auth.dev_login", "user", account.id, {"ip": ip})
    await app_db.commit()
    response = RedirectResponse("/", status_code=303)
    set_auth_cookies(response, raw_token=raw, csrf_token=sess.csrf_token, settings=settings)
    response.headers["Clear-Site-Data"] = '"cache"'
    response.headers["Referrer-Policy"] = "no-referrer"
    return response
