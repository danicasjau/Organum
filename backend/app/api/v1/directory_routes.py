"""Global directory: projects, studios, accounts, memberships, grants and global settings."""

from __future__ import annotations

import asyncio
import io
import re
import secrets
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, File, Response, UploadFile
from PIL import Image, ImageOps
from pydantic import BaseModel, Field
from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_app_db, get_project_registry, get_settings_dep
from app.core.errors import AppError, ConflictError, NotFoundError
from app.core.project_registry import ProjectContext, ProjectRegistry
from app.core.security import AccountAuth, get_account_auth, get_super_auth
from app.core.settings import Settings
from app.models.app_db import KnownProject
from app.models.identity import (
    Account,
    AppAudit,
    CustomRole,
    PermissionGrant,
    ProjectInfo,
    ProjectMember,
    ProjectStudio,
    RoleCapability,
    Studio,
)
from app.models.project_db import Entity, ProjectMeta, Task
from app.models.scheduling import StudioMember
from app.models.user import LinkedStudio, Role, TaskAssignment, User
from app.models.visibility import FolderSetting
from app.services import identity_service as ids
from app.services import mail_templates, mailer
from app.services.auth_service import hash_password, validate_password
from app.services.permissions import OVERRIDE_KEYS
from app.services.resolver import (
    CAPABILITIES,
    DEFAULT_CAPABILITIES,
    can_assign_role,
    can_edit_account,
)
from app.services.studio_sync import sync_project_studios

router = APIRouter(tags=["directory"])

Auth = Annotated[AccountAuth, Depends(get_account_auth)]
Super = Annotated[AccountAuth, Depends(get_super_auth)]
Db = Annotated[AsyncSession, Depends(get_app_db)]
Config = Annotated[Settings, Depends(get_settings_dep)]
Registry = Annotated[ProjectRegistry, Depends(get_project_registry)]

_COLOR = r"^(--[a-z0-9-]{1,28}|#[0-9a-fA-F]{6})$"
_MAX_IMAGE = 12 * 1024 * 1024
COVER_SIZE = (800, 1200)  # movie poster, 2:3


def forbid(message: str) -> AppError:
    return AppError("forbidden", message, status_code=403)


async def read_image(file: UploadFile, size: tuple[int, int]) -> bytes:
    """Decode, crop to a fixed ratio and re-encode: the stored bytes are never the upload."""
    raw = await file.read(_MAX_IMAGE + 1)
    if len(raw) > _MAX_IMAGE:
        raise AppError("file_too_large", "Image exceeds 12 MB", status_code=400)

    def convert() -> bytes:
        try:
            with Image.open(io.BytesIO(raw)) as im:
                fitted = ImageOps.fit(ImageOps.exif_transpose(im).convert("RGB"), size)
        except Exception as exc:
            raise AppError("invalid_image", "Unsupported image", status_code=400) from exc
        out = io.BytesIO()
        fitted.save(out, format="JPEG", quality=88)
        return out.getvalue()

    return await asyncio.to_thread(convert)


async def project_caps(
    db: AsyncSession, auth: AccountAuth, project_uuid: str
) -> tuple[ProjectMember | None, set[str]]:
    if not await ids.can_access_project(db, auth.account, project_uuid):
        raise NotFoundError("project", project_uuid)
    member = await ids.get_member(db, project_uuid, auth.account.id)
    return member, await ids.member_capabilities(db, auth.account, member)


async def need_cap(db: AsyncSession, auth: AccountAuth, project_uuid: str, cap: str) -> None:
    _, caps = await project_caps(db, auth, project_uuid)
    if cap not in caps:
        raise forbid(f"Missing capability '{cap}' in this project")


# --- projects -----------------------------------------------------------------------------


class ProjectPatch(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=128)
    description: str | None = None
    color: str | None = Field(default=None, pattern=_COLOR)
    status: Literal["active", "archived"] | None = None
    folder_paths: dict[str, str] | None = None
    appearance: dict[str, Any] | None = None


class StudioShare(BaseModel):
    studio_id: UUID
    share_pct: float = Field(ge=0, le=100)


class MemberIn(BaseModel):
    role_override: str | None = None
    extra_permissions: dict[str, Literal["deny", "allow"]] = {}


def _known_out(p: KnownProject, info: ProjectInfo | None, role: str, studios: list[Any]) -> Any:
    return {
        "uuid": p.uuid,
        "title": p.name,
        "description": info.description if info else "",
        "color": info.color if info else "--series-1",
        "has_cover": bool(info and info.cover_file),
        "cover_version": info.cover_file if info else None,
        "status": info.status if info else "active",
        "folder_paths": info.folder_paths if info else {},
        "appearance": info.appearance if info else {},
        "studios": studios,
        "my_role": role,
    }


async def _project_rows(db: AsyncSession, auth: AccountAuth, only: str | None = None) -> list[Any]:
    projects = await ids.accessible_projects(db, auth.account)
    if only is not None:
        projects = [p for p in projects if p.uuid == only]
        if not projects:
            raise NotFoundError("project", only)
    uuids = [p.uuid for p in projects]
    infos = {
        i.project_uuid: i
        for i in (
            await db.execute(select(ProjectInfo).where(ProjectInfo.project_uuid.in_(uuids)))
        ).scalars()
    }
    studios: dict[str, list[Any]] = {}
    for ps, st in (
        await db.execute(
            select(ProjectStudio, Studio)
            .join(Studio, Studio.id == ProjectStudio.studio_id)
            .where(ProjectStudio.project_uuid.in_(uuids))
            .order_by(Studio.name)
        )
    ).all():
        studios.setdefault(ps.project_uuid, []).append(
            {
                "studio_id": str(st.id),
                "name": st.name,
                "color": st.color,
                "share_pct": ps.share_pct,
            }
        )
    mine = {
        m.project_uuid: m
        for m in (
            await db.execute(
                select(ProjectMember).where(ProjectMember.account_id == auth.account.id)
            )
        ).scalars()
    }
    out = []
    for p in projects:
        row = _known_out(
            p,
            infos.get(p.uuid),
            ids.effective_role(auth.account, mine.get(p.uuid)),
            studios.get(p.uuid, []),
        )
        row["is_member"] = p.uuid in mine
        caps = await ids.member_capabilities(db, auth.account, mine.get(p.uuid))
        row["capabilities"] = sorted(caps)
        # Server paths are only useful to, and only shown to, people who manage projects.
        row["path"] = p.path if auth.is_super else None
        out.append(row)
    return out


@router.get("/directory/projects")
async def list_projects(auth: Auth, db: Db) -> list[Any]:
    return await _project_rows(db, auth)


@router.get("/directory/projects/{project_uuid}")
async def get_project(project_uuid: str, auth: Auth, db: Db) -> Any:
    return (await _project_rows(db, auth, project_uuid))[0]


@router.patch("/directory/projects/{project_uuid}")
async def patch_project(
    project_uuid: str, body: ProjectPatch, auth: Super, db: Db, registry: Registry
) -> Any:
    known = await db.get(KnownProject, project_uuid)
    if known is None:
        raise NotFoundError("project", project_uuid)
    info = await ids.project_info(db, project_uuid)
    ctx = await registry.get_project(project_uuid, db)
    diff: dict[str, Any] = {}
    if body.title is not None and body.title.strip() != known.name:
        diff["title"] = [known.name, body.title.strip()]
        known.name = body.title.strip()
        ctx.name = known.name
    for key in ("description", "color", "status", "folder_paths", "appearance"):
        value = getattr(body, key)
        if value is not None and value != getattr(info, key):
            diff[key] = [getattr(info, key), value]
            setattr(info, key, value)
    if diff:
        # The project folder is portable: keep its own copy of title and status in step.
        async with ctx.session_factory() as pdb:
            meta = (
                await pdb.execute(select(ProjectMeta).where(ProjectMeta.uuid == project_uuid))
            ).scalar_one_or_none()
            if meta is not None:
                meta.name = known.name
                if "status" in diff:
                    meta.status = info.status
                await pdb.commit()
        await ids.audit(
            db, auth.account.id, "project.updated", "project", project_uuid, diff, project_uuid
        )
        await db.commit()
    return (await _project_rows(db, auth, project_uuid))[0]


def _asset_dir(ctx: ProjectContext, name: str) -> Path:
    path = ctx.pipeline_dir / name
    path.mkdir(parents=True, exist_ok=True)
    return path


@router.post("/directory/projects/{project_uuid}/cover", status_code=204)
async def upload_cover(
    project_uuid: str, auth: Auth, db: Db, registry: Registry, file: UploadFile = File(...)
) -> Response:
    await need_cap(db, auth, project_uuid, "project.cover")
    data = await read_image(file, COVER_SIZE)
    ctx = await registry.get_project(project_uuid, db)
    info = await ids.project_info(db, project_uuid)
    folder = _asset_dir(ctx, "covers")
    name = f"{secrets.token_hex(8)}.jpg"
    await asyncio.to_thread((folder / name).write_bytes, data)
    if info.cover_file:
        (folder / info.cover_file).unlink(missing_ok=True)
    info.cover_file = name
    await ids.audit(db, auth.account.id, "project.cover", "project", project_uuid, {}, project_uuid)
    await db.commit()
    return Response(status_code=204)


@router.delete("/directory/projects/{project_uuid}/cover", status_code=204)
async def remove_cover(project_uuid: str, auth: Auth, db: Db, registry: Registry) -> Response:
    await need_cap(db, auth, project_uuid, "project.cover")
    ctx = await registry.get_project(project_uuid, db)
    info = await ids.project_info(db, project_uuid)
    if info.cover_file:
        (_asset_dir(ctx, "covers") / info.cover_file).unlink(missing_ok=True)
        info.cover_file = None
        await db.commit()
    return Response(status_code=204)


@router.get("/directory/projects/{project_uuid}/cover")
async def get_cover(project_uuid: str, auth: Auth, db: Db, registry: Registry) -> Response:
    if not await ids.can_access_project(db, auth.account, project_uuid):
        raise NotFoundError("project", project_uuid)
    info = await ids.project_info(db, project_uuid)
    ctx = await registry.get_project(project_uuid, db)
    path = ctx.pipeline_dir / "covers" / (info.cover_file or "-")
    if not info.cover_file or not path.is_file():
        raise NotFoundError("cover", project_uuid)
    return Response(
        await asyncio.to_thread(path.read_bytes),
        media_type="image/jpeg",
        headers={"Cache-Control": "private, max-age=3600"},
    )


@router.put("/directory/projects/{project_uuid}/studios")
async def put_project_studios(
    project_uuid: str, body: list[StudioShare], auth: Super, db: Db, registry: Registry
) -> Any:
    """Cost Control shares (Admin and Executive Producer). A listed studio that is not linked yet
    is linked; a linked studio left out keeps its link with a 0% share. Unlinking is done only
    from inside the project (DELETE /projects/{p}/studios/{id}), never as a side effect here."""
    await project_caps(db, auth, project_uuid)
    if sum(s.share_pct for s in body) > 100.0001:
        raise AppError("invalid_share", "Studio shares exceed 100%", status_code=400)
    if len({s.studio_id for s in body}) != len(body):
        raise AppError("invalid_share", "A studio is listed twice", status_code=400)
    shares = {s.studio_id: s.share_pct for s in body}
    for sid in shares:
        if await db.get(Studio, sid) is None:
            raise NotFoundError("studio", str(sid))
    linked = {
        r.studio_id: r
        for r in (
            await db.execute(
                select(ProjectStudio).where(ProjectStudio.project_uuid == project_uuid)
            )
        ).scalars()
    }
    for sid, row in linked.items():
        row.share_pct = shares.get(sid, 0.0)
    for sid, pct in shares.items():
        if sid not in linked:
            db.add(ProjectStudio(project_uuid=project_uuid, studio_id=sid, share_pct=pct))
    await ids.audit(
        db,
        auth.account.id,
        "project.studios",
        "project",
        project_uuid,
        {str(s.studio_id): s.share_pct for s in body},
        project_uuid,
    )
    await db.commit()
    ctx = await registry.get_project(project_uuid, db)
    async with ctx.session_factory() as pdb:
        if await sync_project_studios(db, pdb, project_uuid):
            await pdb.commit()
    return (await _project_rows(db, auth, project_uuid))[0]["studios"]


@router.get("/directory/projects/{project_uuid}/members")
async def list_members(project_uuid: str, auth: Auth, db: Db) -> list[Any]:
    await project_caps(db, auth, project_uuid)
    rows = await db.execute(
        select(ProjectMember, Account)
        .join(Account, Account.id == ProjectMember.account_id)
        .where(ProjectMember.project_uuid == project_uuid)
        .order_by(Account.display_name)
    )
    return [
        {
            "account_id": str(a.id),
            "username": a.username,
            "display_name": a.display_name,
            "role": a.role,
            "active": a.active,
            "role_override": m.role_override,
            "extra_permissions": m.extra_permissions,
        }
        for m, a in rows.all()
    ]


async def _manageable(db: AsyncSession, auth: AccountAuth, account_id: UUID) -> Account:
    target = await db.get(Account, account_id)
    if target is None:
        raise NotFoundError("account", str(account_id))
    if not can_edit_account(str(auth.account.id), auth.account.role, str(target.id), target.role):
        raise forbid("Only an Admin can edit an Admin, an Executive Producer or themselves")
    return target


@router.put("/directory/projects/{project_uuid}/members/{account_id}", status_code=204)
async def put_member(
    project_uuid: str, account_id: UUID, body: MemberIn, auth: Auth, db: Db
) -> Response:
    await need_cap(db, auth, project_uuid, "user.manage")
    target = await _manageable(db, auth, account_id)
    role = body.role_override
    if role is not None and (not await ids.is_valid_role(db, role) or ids.is_super(role)):
        raise AppError("invalid_role", "Not a valid project role", status_code=400)
    unknown = set(body.extra_permissions) - OVERRIDE_KEYS
    if unknown:
        raise AppError(
            "invalid_capability", f"Unknown permission: {', '.join(sorted(unknown))}", 400
        )
    await ids.guard_last_admin(db, target, overrides=body.extra_permissions)
    member = await ids.get_member(db, project_uuid, account_id)
    if member is None:
        if not auth.is_super and await _shared_projects(db, auth, account_id) == 0:
            # A producer cannot pull in people from projects they know nothing about.
            raise NotFoundError("account", str(account_id))
        member = ProjectMember(project_uuid=project_uuid, account_id=account_id)
        db.add(member)
    member.role_override = role
    member.extra_permissions = dict(body.extra_permissions)
    await ids.audit(
        db,
        auth.account.id,
        "member.set",
        "user",
        account_id,
        {"role_override": role, "extra": body.extra_permissions},
        project_uuid,
    )
    await db.commit()
    return Response(status_code=204)


@router.delete("/directory/projects/{project_uuid}/members/{account_id}", status_code=204)
async def remove_member(project_uuid: str, account_id: UUID, auth: Auth, db: Db) -> Response:
    await need_cap(db, auth, project_uuid, "user.manage")
    await _manageable(db, auth, account_id)
    if account_id == auth.account.id and auth.account.role != "admin":
        raise forbid("You cannot remove yourself from a project")
    await db.execute(
        delete(ProjectMember).where(
            ProjectMember.project_uuid == project_uuid, ProjectMember.account_id == account_id
        )
    )
    await ids.audit(db, auth.account.id, "member.removed", "user", account_id, {}, project_uuid)
    await db.commit()
    return Response(status_code=204)


# --- studios ------------------------------------------------------------------------------


StudioKind = Literal["internal", "external", "client", "group"]


class StudioIn(BaseModel):
    name: str = Field(min_length=1, max_length=128)
    kind: StudioKind = "internal"
    color: str = Field(default="--series-1", pattern=_COLOR)


async def _sync_linked(db: AsyncSession, registry: ProjectRegistry, studio_id: UUID) -> None:
    """Copy a studio's name, kind and colour into every project it is linked to."""
    rows = await db.execute(
        select(ProjectStudio.project_uuid).where(ProjectStudio.studio_id == studio_id)
    )
    for project_uuid in rows.scalars().all():
        try:
            ctx = await registry.get_project(project_uuid, db)
        except AppError:
            continue
        async with ctx.session_factory() as pdb:
            if await sync_project_studios(db, pdb, project_uuid):
                await pdb.commit()


def _studio_out(s: Studio) -> Any:
    return {
        "id": str(s.id),
        "name": s.name,
        "kind": s.kind,
        "color": s.color,
        "has_logo": bool(s.logo_file),
        "logo_version": s.logo_file,
    }


async def visible_studio_ids(db: AsyncSession, auth: AccountAuth) -> set[UUID] | None:
    """None = all. Others see their home studio and the studios of their projects."""
    if auth.is_super:
        return None
    rows = await db.execute(
        select(ProjectStudio.studio_id)
        .join(ProjectMember, ProjectMember.project_uuid == ProjectStudio.project_uuid)
        .where(ProjectMember.account_id == auth.account.id)
    )
    out = set(rows.scalars().all())
    if auth.account.studio_id:
        out.add(auth.account.studio_id)
    return out


@router.get("/directory/studios")
async def list_studios(auth: Auth, db: Db) -> list[Any]:
    allowed = await visible_studio_ids(db, auth)
    rows = (await db.execute(select(Studio).order_by(Studio.name))).scalars().all()
    return [_studio_out(s) for s in rows if allowed is None or s.id in allowed]


@router.post("/directory/studios", status_code=201)
async def create_studio(body: StudioIn, auth: Super, db: Db) -> Any:
    name = body.name.strip()
    if await db.scalar(select(func.count()).where(Studio.name == name)):
        raise ConflictError(f"Studio '{name}' already exists")
    s = Studio(name=name, kind=body.kind, color=body.color)
    db.add(s)
    await db.flush()
    await ids.audit(db, auth.account.id, "studio.created", "studio", s.id, {"name": name})
    await db.commit()
    return _studio_out(s)


@router.patch("/directory/studios/{studio_id}")
async def patch_studio(
    studio_id: UUID, body: StudioIn, auth: Super, db: Db, registry: Registry
) -> Any:
    s = await db.get(Studio, studio_id)
    if s is None:
        raise NotFoundError("studio", str(studio_id))
    clash = select(func.count()).where(Studio.name == body.name.strip(), Studio.id != s.id)
    if await db.scalar(clash):
        raise ConflictError("Another studio has this name")
    diff = {
        "name": [s.name, body.name.strip()],
        "kind": [s.kind, body.kind],
        "color": [s.color, body.color],
    }
    s.name, s.kind, s.color = body.name.strip(), body.kind, body.color
    await ids.audit(db, auth.account.id, "studio.updated", "studio", s.id, diff)
    await db.commit()
    await _sync_linked(db, registry, s.id)
    return _studio_out(s)


@router.delete("/directory/studios/{studio_id}", status_code=204)
async def delete_studio(studio_id: UUID, auth: Super, db: Db, cfg: Config) -> Response:
    s = await db.get(Studio, studio_id)
    if s is None:
        raise NotFoundError("studio", str(studio_id))
    if await db.scalar(select(func.count()).where(ProjectStudio.studio_id == studio_id)):
        raise ConflictError("This studio is still linked to projects: unlink it first")
    await db.delete(s)
    await ids.audit(db, auth.account.id, "studio.deleted", "studio", studio_id, {"name": s.name})
    await db.commit()
    if s.logo_file:
        (cfg.studio_logos_dir / s.logo_file).unlink(missing_ok=True)
    return Response(status_code=204)


@router.post("/directory/studios/{studio_id}/logo", status_code=204)
async def upload_studio_logo(
    studio_id: UUID, auth: Super, db: Db, cfg: Config, file: UploadFile = File(...)
) -> Response:
    s = await db.get(Studio, studio_id)
    if s is None:
        raise NotFoundError("studio", str(studio_id))
    raw = await file.read(_MAX_IMAGE + 1)
    if len(raw) > _MAX_IMAGE:
        raise AppError("file_too_large", "Image exceeds 12 MB", status_code=400)

    def convert() -> bytes:
        try:
            with Image.open(io.BytesIO(raw)) as im:
                logo = im.convert("RGBA")
                logo.thumbnail((512, 512))
        except Exception as exc:
            raise AppError("invalid_image", "Unsupported image", status_code=400) from exc
        out = io.BytesIO()
        logo.save(out, format="PNG")
        return out.getvalue()

    data = await asyncio.to_thread(convert)
    cfg.studio_logos_dir.mkdir(parents=True, exist_ok=True)
    name = f"{secrets.token_hex(8)}.png"
    await asyncio.to_thread((cfg.studio_logos_dir / name).write_bytes, data)
    old, s.logo_file = s.logo_file, name
    await ids.audit(db, auth.account.id, "studio.logo", "studio", studio_id)
    await db.commit()
    if old:
        (cfg.studio_logos_dir / old).unlink(missing_ok=True)
    return Response(status_code=204)


@router.get("/directory/studios/{studio_id}/logo")
async def get_studio_logo(studio_id: UUID, auth: Auth, db: Db, cfg: Config) -> Response:
    allowed = await visible_studio_ids(db, auth)
    s = await db.get(Studio, studio_id)
    visible = s is not None and (allowed is None or studio_id in allowed)
    path = cfg.studio_logos_dir / ((s.logo_file if s and visible else None) or "-")
    if not path.is_file():
        raise NotFoundError("logo", str(studio_id))
    return Response(
        await asyncio.to_thread(path.read_bytes),
        media_type="image/png",
        headers={"Cache-Control": "private, max-age=3600"},
    )


# --- accounts (Users panel) ---------------------------------------------------------------


class AccountIn(BaseModel):
    username: str = Field(min_length=2, max_length=64, pattern=r"^[A-Za-z0-9._@-]+$")
    display_name: str = ""
    email: str | None = None
    password: str
    role: str
    studio_id: UUID | None = None
    project_uuids: list[str] = []


class AccountPatch(BaseModel):
    display_name: str | None = None
    email: str | None = None
    role: str | None = None
    studio_id: UUID | None = None
    active: bool | None = None
    cost_read_only: bool | None = None


class ResetIn(BaseModel):
    password: str | None = None


async def _shared_projects(db: AsyncSession, auth: AccountAuth, account_id: UUID) -> int:
    mine = select(ProjectMember.project_uuid).where(ProjectMember.account_id == auth.account.id)
    return int(
        await db.scalar(
            select(func.count()).where(
                ProjectMember.account_id == account_id, ProjectMember.project_uuid.in_(mine)
            )
        )
        or 0
    )


async def _account_rows(
    db: AsyncSession, registry: ProjectRegistry, auth: AccountAuth, only: UUID | None = None
) -> list[Any]:
    projects = await ids.accessible_projects(db, auth.account)
    uuids = {p.uuid: p.name for p in projects}
    stmt = select(Account).order_by(Account.display_name)
    if not auth.is_super:
        peers = select(ProjectMember.account_id).where(ProjectMember.project_uuid.in_(uuids))
        stmt = stmt.where(Account.id.in_(peers) | (Account.id == auth.account.id))
    if only is not None:
        stmt = stmt.where(Account.id == only)
    accounts = (await db.execute(stmt)).scalars().all()
    members: dict[UUID, list[ProjectMember]] = {}
    for m in (
        await db.execute(select(ProjectMember).where(ProjectMember.project_uuid.in_(uuids)))
    ).scalars():
        members.setdefault(m.account_id, []).append(m)
    studios = {s.id: s.name for s in (await db.execute(select(Studio))).scalars()}

    # Derived, read-only: active tasks, studios and photo come from the project databases.
    tasks: dict[str, int] = {}
    member_of: dict[str, set[str]] = {}
    avatars: dict[str, tuple[str, str]] = {}
    for p in projects:
        try:
            ctx = await registry.get_project(p.uuid, db)
        except AppError:
            continue
        async with ctx.session_factory() as pdb:
            for uname, n in (
                await pdb.execute(
                    select(User.username, func.count(func.distinct(Task.id)))
                    .join(TaskAssignment, TaskAssignment.user_id == User.id)
                    .join(Task, Task.id == TaskAssignment.task_id)
                    .where(Task.status.not_in(["APP", "HLD"]))
                    .group_by(User.username)
                )
            ).all():
                tasks[uname] = tasks.get(uname, 0) + n
            for uname, cname in (
                await pdb.execute(
                    select(User.username, LinkedStudio.name).join(
                        LinkedStudio, LinkedStudio.id == User.studio_id
                    )
                )
            ).all():
                member_of.setdefault(uname, set()).add(cname)
            for uname, cname in (
                await pdb.execute(
                    select(User.username, LinkedStudio.name)
                    .join(StudioMember, StudioMember.user_id == User.id)
                    .join(LinkedStudio, LinkedStudio.id == StudioMember.studio_id)
                )
            ).all():
                member_of.setdefault(uname, set()).add(cname)
            for uname, uid in (
                await pdb.execute(
                    select(User.username, User.id).where(User.avatar_file.is_not(None))
                )
            ).all():
                avatars.setdefault(uname, (p.uuid, str(uid)))
    out = []
    for a in accounts:
        photo = avatars.get(a.username)
        out.append(
            {
                "id": str(a.id),
                "username": a.username,
                "display_name": a.display_name,
                "email": a.email,
                "role": a.role,
                "studio_id": str(a.studio_id) if a.studio_id else None,
                "studio_name": studios.get(a.studio_id) if a.studio_id else None,
                "active": a.active,
                "cost_read_only": a.cost_read_only,
                "must_change_password": a.must_change_password,
                "last_login": a.last_login.isoformat() if a.last_login else None,
                "projects": [
                    {
                        "project_uuid": m.project_uuid,
                        "title": uuids[m.project_uuid],
                        "role_override": m.role_override,
                        "extra_permissions": m.extra_permissions,
                    }
                    for m in members.get(a.id, [])
                ],
                "active_tasks": tasks.get(a.username, 0),
                "studios": sorted(member_of.get(a.username, set())),
                "avatar_url": f"/api/v1/projects/{photo[0]}/users/{photo[1]}/avatar"
                if photo
                else None,
                "can_edit": "user.manage" in auth.capabilities
                and can_edit_account(str(auth.account.id), auth.account.role, str(a.id), a.role),
            }
        )
    return out


async def _home_studio(db: AsyncSession, auth: AccountAuth, studio_id: UUID | None) -> None:
    if studio_id is None:
        return
    allowed = await visible_studio_ids(db, auth)
    if await db.get(Studio, studio_id) is None or (
        allowed is not None and studio_id not in allowed
    ):
        raise NotFoundError("studio", str(studio_id))


@router.get("/directory/accounts")
async def list_accounts(auth: Auth, db: Db, registry: Registry) -> list[Any]:
    if not auth.is_super and auth.account.role == "client":
        raise forbid("Clients cannot list users")
    return await _account_rows(db, registry, auth)


@router.post("/directory/accounts", status_code=201)
async def create_account(body: AccountIn, auth: Auth, db: Db, registry: Registry) -> Any:
    auth.need("user.manage")
    if not await ids.is_valid_role(db, body.role):
        raise AppError("invalid_role", "Unknown role", status_code=400)
    if not can_assign_role(auth.account.role, body.role):
        raise forbid("Only an Admin can give the Admin or Executive Producer role")
    if not auth.is_super and not body.project_uuids:
        raise AppError("invalid_request", "Choose at least one project", status_code=400)
    for p in body.project_uuids:
        await need_cap(db, auth, p, "user.manage")
    await _home_studio(db, auth, body.studio_id)
    if await db.scalar(select(func.count()).where(Account.username == body.username)):
        raise ConflictError(f"Username '{body.username}' already exists")
    validate_password(body.password, body.username)
    a = Account(
        username=body.username,
        display_name=body.display_name.strip() or body.username,
        email=(body.email or "").strip() or None,
        password_hash=hash_password(body.password),
        role=body.role,
        studio_id=body.studio_id,
        must_change_password=True,
    )
    db.add(a)
    await db.flush()
    for p in set(body.project_uuids):
        db.add(ProjectMember(project_uuid=p, account_id=a.id, extra_permissions={}))
    welcome = await _welcome(db, a)
    await ids.audit(
        db,
        auth.account.id,
        "user.created",
        "user",
        a.id,
        {"username": a.username, "role": a.role},
    )
    await db.commit()
    if welcome is not None:
        await mailer.send_quietly(*welcome)
    row = (await _account_rows(db, registry, auth, a.id))[0]
    row["welcome_sent"] = welcome is not None
    return row


_WELCOME_HOURS = 72


async def _welcome(
    db: AsyncSession, a: Account, *, force: bool = False
) -> tuple[mailer.SmtpConfig, str, str, str, str] | None:
    """Welcome email with a link to choose a password (valid 72 hours); None when it is off.

    The password itself is never emailed.
    """
    from app.core.settings import get_settings

    rules = await mail_templates.load_automations(db)
    cfg = await mailer.load_config(db)
    if cfg is None or not a.email or not (rules["welcome"] or force):
        return None
    token = secrets.token_urlsafe(32)
    a.reset_token_hash = ids.hash_token(token)
    a.reset_expires_at = datetime.now(UTC) + timedelta(hours=_WELCOME_HOURS)
    link = f"{get_settings().public_url.rstrip('/')}/login?reset={token}"
    values = {"name": a.display_name, "username": a.username}
    plain, html = mail_templates.render(
        title=mail_templates.fill(rules["welcome_subject"], **values),
        text=mail_templates.fill(rules["welcome_message"], **values)
        + f"\n\nThe button works for {_WELCOME_HOURS} hours.",
        button="Choose my password",
        link=link,
        footer=rules["footer"],
    )
    subject = mail_templates.fill(rules["welcome_subject"], **values)
    return cfg, a.email, subject, plain, html


@router.post("/directory/accounts/{account_id}/welcome", status_code=204)
async def send_welcome(account_id: UUID, auth: Auth, db: Db) -> Response:
    """Send the welcome email again (for example after fixing the address)."""
    auth.need("user.manage")
    a = await _manageable(db, auth, account_id)
    if not a.email:
        raise AppError("no_email", "This person has no email address", status_code=400)
    welcome = await _welcome(db, a, force=True)
    if welcome is None:
        raise AppError("smtp_missing", "Email is not configured", status_code=400)
    await ids.audit(db, auth.account.id, "user.welcome_sent", "user", a.id)
    await db.commit()
    await mailer.send(*welcome)
    return Response(status_code=204)


@router.delete("/directory/accounts/{account_id}", status_code=204)
async def delete_account(account_id: UUID, auth: Auth, db: Db) -> Response:
    """Admin only. Work in the projects (tasks, versions, comments) keeps the username."""
    _admin_only(auth)
    if account_id == auth.account.id:
        raise AppError("invalid_request", "You cannot delete your own account", status_code=400)
    a = await db.get(Account, account_id)
    if a is None:
        raise NotFoundError("account", str(account_id))
    if a.role == "admin":
        admins = await db.scalar(
            select(func.count()).where(Account.role == "admin", Account.active.is_(True))
        )
        if (admins or 0) <= 1:
            raise AppError("last_admin", "The last Admin cannot be deleted", status_code=400)
    from app.models.identity import AccountSession
    from app.models.social import Notification, NotificationPref, ShareLink, Watcher

    # Review links they created stay; they move to the Admin who deletes the account.
    for link in (await db.execute(select(ShareLink).where(ShareLink.created_by == a.id))).scalars():
        link.created_by = auth.account.id
    for model in (Notification, NotificationPref, Watcher, AccountSession, ProjectMember):
        await db.execute(delete(model).where(model.account_id == a.id))
    await ids.audit(
        db, auth.account.id, "user.deleted", "user", a.id, {"username": a.username, "role": a.role}
    )
    await db.delete(a)
    await db.commit()
    return Response(status_code=204)


@router.patch("/directory/accounts/{account_id}")
async def patch_account(
    account_id: UUID, body: AccountPatch, auth: Auth, db: Db, registry: Registry
) -> Any:
    auth.need("user.manage")
    a = await _manageable(db, auth, account_id)
    if not auth.is_super:
        total = await db.scalar(select(func.count()).where(ProjectMember.account_id == account_id))
        shared = await _shared_projects(db, auth, account_id)
        if shared == 0:
            raise NotFoundError("account", str(account_id))
        if shared != total:
            # Global fields affect projects this person cannot see.
            raise forbid("This person also works on projects outside yours")
    fields = body.model_fields_set
    diff: dict[str, Any] = {}
    role = body.role if "role" in fields and body.role else a.role
    if role != a.role:
        if not await ids.is_valid_role(db, role):
            raise AppError("invalid_role", "Unknown role", status_code=400)
        if not can_assign_role(auth.account.role, role):
            raise forbid("Only an Admin can give the Admin or Executive Producer role")
    await ids.guard_last_admin(db, a, role=role, active=body.active)
    if "studio_id" in fields:
        await _home_studio(db, auth, body.studio_id)
    if "cost_read_only" in fields and not auth.is_super:
        raise forbid("Only Admin and Executive Producer can change Cost Control access")
    updates: dict[str, Any] = {"role": role}
    if body.display_name is not None and body.display_name.strip():
        updates["display_name"] = body.display_name.strip()
    if "email" in fields:
        updates["email"] = (body.email or "").strip() or None
    if "studio_id" in fields:
        updates["studio_id"] = body.studio_id
    for key in ("active", "cost_read_only"):
        if getattr(body, key) is not None:
            updates[key] = getattr(body, key)
    for key, value in updates.items():
        if getattr(a, key) != value:
            diff[key] = [str(getattr(a, key)), str(value)]
            setattr(a, key, value)
    if body.active is False:
        await ids.revoke_sessions(db, a.id)
    if diff:
        await ids.audit(db, auth.account.id, "user.updated", "user", a.id, diff)
    await db.commit()
    return (await _account_rows(db, registry, auth, a.id))[0]


@router.post("/directory/accounts/{account_id}/reset-password")
async def reset_account_password(account_id: UUID, body: ResetIn, auth: Auth, db: Db) -> Any:
    """Set a temporary password (generated when omitted) and sign the person out everywhere."""
    auth.need("user.manage")
    a = await _manageable(db, auth, account_id)
    if not auth.is_super and await _shared_projects(db, auth, account_id) == 0:
        raise NotFoundError("account", str(account_id))
    temp = body.password or secrets.token_urlsafe(12)
    validate_password(temp, a.username)
    a.password_hash = hash_password(temp)
    a.must_change_password = True
    a.has_initial_password = False
    await ids.revoke_sessions(db, a.id)
    await ids.audit(db, auth.account.id, "auth.password_reset", "user", a.id)
    await db.commit()
    return {"temporary_password": None if body.password else temp}


# --- folder and entity permissions ---------------------------------------------------------


class AccessRule(BaseModel):
    subject_type: Literal["user", "role"]
    subject_id: str
    level: Literal["view", "comment", "edit", "hidden"]


class FolderIn(BaseModel):
    rel_path: str
    display_name: str = ""
    color: str = Field(default="", pattern=r"^$|" + _COLOR)
    visibility: Literal["inherit", "restricted"] = "inherit"
    rules: list[AccessRule] = []


class EntityAccessIn(BaseModel):
    visibility: Literal["inherit", "restricted"] = "inherit"
    cost_sensitive: bool = False
    rules: list[AccessRule] = []


def clean_rel(raw: str) -> str:
    rel = raw.replace("\\", "/").strip("/")
    if not rel or any(p in {"", ".", ".."} for p in rel.split("/")) or ":" in rel:
        raise AppError("invalid_path", "Invalid folder path", status_code=400)
    return rel


async def _rules_out(db: AsyncSession, project_uuid: str, rtype: str, rid: str) -> list[Any]:
    rows = await db.execute(
        select(PermissionGrant).where(
            PermissionGrant.project_uuid == project_uuid,
            PermissionGrant.resource_type == rtype,
            PermissionGrant.resource_id == rid,
        )
    )
    return [
        {
            "subject_type": g.subject_type,
            "subject_id": g.subject_id,
            "level": "hidden" if g.effect == "deny" else g.level,
        }
        for g in rows.scalars()
    ]


async def _replace_rules(
    db: AsyncSession,
    auth: AccountAuth,
    project_uuid: str,
    rtype: str,
    rid: str,
    rules: list[AccessRule],
) -> None:
    where = (
        PermissionGrant.project_uuid == project_uuid,
        PermissionGrant.resource_type == rtype,
        PermissionGrant.resource_id == rid,
    )
    await db.execute(delete(PermissionGrant).where(*where))
    for r in rules:
        if r.subject_type == "role":
            if not await ids.is_valid_role(db, r.subject_id):
                raise AppError("invalid_role", "Unknown role", status_code=400)
        else:
            member = await ids.get_member(db, project_uuid, UUID(r.subject_id))
            if member is None:
                raise AppError("invalid_user", "Not a member of this project", status_code=400)
        effect = "deny" if r.level == "hidden" else "allow"
        level = "view" if r.level == "hidden" else r.level
        db.add(
            PermissionGrant(
                project_uuid=project_uuid,
                subject_type=r.subject_type,
                subject_id=r.subject_id,
                resource_type=rtype,
                resource_id=rid,
                effect=effect,
                level=level,
            )
        )
    await ids.audit(
        db,
        auth.account.id,
        "permissions.set",
        rtype,
        rid[:128],
        {"rules": [r.model_dump() for r in rules]},
        project_uuid,
    )


@router.get("/directory/projects/{project_uuid}/folders")
async def list_folders(project_uuid: str, auth: Auth, db: Db, registry: Registry) -> list[Any]:
    """Color, image and display name of folders the caller can see."""
    from app.core.security import build_auth_context
    from app.services.visibility import folder_hidden

    ctx_auth = await build_auth_context(db, registry, auth.account, auth.session, project_uuid)
    ctx = await registry.get_project(project_uuid, db)
    async with ctx.session_factory() as pdb:
        rows = (await pdb.execute(select(FolderSetting))).scalars().all()
    return [
        {
            "rel_path": f.rel_path,
            "display_name": f.display_name,
            "color": f.color,
            "image": f.image_file,
            "visibility": f.visibility,
        }
        for f in rows
        if not folder_hidden(f.rel_path, ctx_auth.hidden_folders)
    ]


@router.get("/directory/projects/{project_uuid}/folder-access")
async def get_folder_access(project_uuid: str, rel_path: str, auth: Auth, db: Db) -> list[Any]:
    await need_cap(db, auth, project_uuid, "folder.permissions")
    return await _rules_out(db, project_uuid, "folder", clean_rel(rel_path))


@router.put("/directory/projects/{project_uuid}/folders", status_code=204)
async def put_folder(
    project_uuid: str, body: FolderIn, auth: Auth, db: Db, registry: Registry
) -> Response:
    await need_cap(db, auth, project_uuid, "folder.permissions")
    rel = clean_rel(body.rel_path)
    ctx = await registry.get_project(project_uuid, db)
    if not (ctx.production_dir / rel).is_dir():
        raise NotFoundError("folder", rel)
    async with ctx.session_factory() as pdb:
        f = await pdb.get(FolderSetting, rel)
        if f is None:
            f = FolderSetting(rel_path=rel)
            pdb.add(f)
        f.display_name = body.display_name.strip()[:128]
        f.color = body.color
        f.visibility = body.visibility
        await pdb.commit()
    await _replace_rules(db, auth, project_uuid, "folder", rel, body.rules)
    await db.commit()
    return Response(status_code=204)


@router.post("/directory/projects/{project_uuid}/folder-image", status_code=204)
async def upload_folder_image(
    project_uuid: str,
    rel_path: str,
    auth: Auth,
    db: Db,
    registry: Registry,
    file: UploadFile = File(...),
) -> Response:
    await need_cap(db, auth, project_uuid, "folder.permissions")
    rel = clean_rel(rel_path)
    data = await read_image(file, (480, 270))
    ctx = await registry.get_project(project_uuid, db)
    name = f"{secrets.token_hex(8)}.jpg"
    folder = _asset_dir(ctx, "folder_images")
    await asyncio.to_thread((folder / name).write_bytes, data)
    async with ctx.session_factory() as pdb:
        f = await pdb.get(FolderSetting, rel)
        if f is None:
            f = FolderSetting(rel_path=rel)
            pdb.add(f)
        elif f.image_file:
            (folder / f.image_file).unlink(missing_ok=True)
        f.image_file = name
        await pdb.commit()
    return Response(status_code=204)


@router.get("/directory/projects/{project_uuid}/folder-image")
async def get_folder_image(
    project_uuid: str, rel_path: str, auth: Auth, db: Db, registry: Registry
) -> Response:
    rel = clean_rel(rel_path)
    visible = {f["rel_path"]: f for f in await list_folders(project_uuid, auth, db, registry)}
    image = visible.get(rel, {}).get("image")
    ctx = await registry.get_project(project_uuid, db)
    path = ctx.pipeline_dir / "folder_images" / (image or "-")
    if not image or not path.is_file():
        raise NotFoundError("image", rel)
    return Response(await asyncio.to_thread(path.read_bytes), media_type="image/jpeg")


@router.get("/directory/projects/{project_uuid}/entity-access/{target_id}")
async def get_entity_access(
    project_uuid: str, target_id: UUID, auth: Auth, db: Db, registry: Registry
) -> Any:
    await need_cap(db, auth, project_uuid, "folder.permissions")
    ctx = await registry.get_project(project_uuid, db)
    async with ctx.session_factory() as pdb:
        ent = await pdb.get(Entity, target_id)
    if ent is None:
        raise NotFoundError("entity", str(target_id))
    return {
        "visibility": ent.visibility,
        "cost_sensitive": ent.cost_sensitive,
        "rules": await _rules_out(db, project_uuid, "entity", str(target_id)),
    }


@router.put("/directory/projects/{project_uuid}/entity-access/{target_id}", status_code=204)
async def put_entity_access(
    project_uuid: str,
    target_id: UUID,
    body: EntityAccessIn,
    auth: Auth,
    db: Db,
    registry: Registry,
) -> Response:
    _, caps = await project_caps(db, auth, project_uuid)
    if "folder.permissions" not in caps:
        raise forbid("Missing capability 'folder.permissions' in this project")
    ctx = await registry.get_project(project_uuid, db)
    async with ctx.session_factory() as pdb:
        ent = await pdb.get(Entity, target_id)
        if ent is None:
            raise NotFoundError("entity", str(target_id))
        if body.cost_sensitive != ent.cost_sensitive and "cost.view" not in caps:
            raise forbid("Cost-sensitive documents need Cost Control access")
        ent.visibility = body.visibility
        ent.cost_sensitive = body.cost_sensitive
        await pdb.commit()
    await _replace_rules(db, auth, project_uuid, "entity", str(target_id), body.rules)
    await db.commit()
    return Response(status_code=204)


# --- global settings ------------------------------------------------------------------------


class SmtpIn(BaseModel):
    host: str = ""
    port: int = Field(default=587, ge=1, le=65535)
    username: str = ""
    password: str | None = None
    sender: str = ""
    security: Literal["starttls", "ssl", "none"] = "starttls"


class SmtpTest(BaseModel):
    to: str
    kind: Literal["test", "welcome"] = "test"


class CapabilityIn(BaseModel):
    role: str
    capability: str
    allowed: bool


@router.get("/directory/settings")
async def get_global_settings(auth: Auth, db: Db) -> Any:
    out: dict[str, Any] = {
        "smtp_configured": await mailer.load_config(db) is not None,
    }
    if auth.account.role == "admin":
        raw = await ids.get_setting(db, mailer.SMTP_KEY) or {}
        out["smtp"] = {k: v for k, v in raw.items() if k != "password"}
        out["smtp"]["has_password"] = bool(raw.get("password"))
        out["mail"] = await mail_templates.load_automations(db)
    return out


def _admin_only(auth: AccountAuth) -> None:
    if auth.account.role != "admin":
        raise forbid("Only Admin can change this")


@router.put("/directory/settings/smtp")
async def put_smtp(body: SmtpIn, auth: Auth, db: Db) -> Any:
    _admin_only(auth)
    old = await ids.get_setting(db, mailer.SMTP_KEY) or {}
    raw = body.model_dump()
    # The stored password is only reused for the same server, so that changing the host cannot
    # send it somewhere else.
    if raw["password"] is None:
        raw["password"] = old.get("password", "") if old.get("host") == body.host else ""
    await ids.set_setting(db, mailer.SMTP_KEY, raw)
    await ids.audit(db, auth.account.id, "settings.smtp", "settings", "smtp", {"host": body.host})
    await db.commit()
    return await get_global_settings(auth, db)


@router.post("/directory/settings/smtp/test", status_code=204)
async def test_smtp(body: SmtpTest, auth: Auth, db: Db) -> Response:
    _admin_only(auth)
    cfg = await mailer.load_config(db)
    if cfg is None:
        raise AppError("smtp_missing", "SMTP is not configured", status_code=400)
    rules = await mail_templates.load_automations(db)
    if body.kind == "welcome":
        values = {"name": auth.account.display_name, "username": auth.account.username}
        subject = mail_templates.fill(rules["welcome_subject"], **values)
        plain, html = mail_templates.render(
            title=subject,
            text=mail_templates.fill(rules["welcome_message"], **values),
            button="Choose my password",
            link="https://example.invalid/preview",
            footer=rules["footer"],
        )
        await mailer.send(cfg, body.to, f"[Preview] {subject}", plain, html)
    else:
        plain, html = mail_templates.render(
            title="Test email", text="The email settings of ORGANUM work.", footer=rules["footer"]
        )
        await mailer.send(cfg, body.to, "ORGANUM test email", plain, html)
    return Response(status_code=204)


class MailRulesIn(BaseModel):
    welcome: bool = True
    welcome_subject: str = Field(default="Welcome to ORGANUM", min_length=1, max_length=200)
    welcome_message: str = Field(default="", max_length=5000)
    notifications: bool = False
    types: list[str] = []
    footer: str = Field(default="", max_length=500)


@router.put("/directory/settings/mail")
async def put_mail_rules(body: MailRulesIn, auth: Auth, db: Db) -> Any:
    from app.services.notify import EVENT_TYPES

    _admin_only(auth)
    value = body.model_dump()
    value["types"] = [x for x in dict.fromkeys(body.types) if x in EVENT_TYPES]
    if not value["welcome_message"].strip():
        value["welcome_message"] = mail_templates.DEFAULT_WELCOME
    await mail_templates.save_automations(db, value)
    await ids.audit(db, auth.account.id, "settings.mail", "settings", "mail", value)
    await db.commit()
    return await get_global_settings(auth, db)


# --- language of each person ------------------------------------------------------------------

LANGUAGES = ("en", "es", "ca", "fr", "de")


class LanguageIn(BaseModel):
    language: Literal["en", "es", "ca", "fr", "de"]


@router.get("/directory/me/language")
async def get_language(auth: Auth, db: Db) -> Any:
    value = await ids.get_setting(db, f"lang:{auth.account.id}")
    return {"language": value if value in LANGUAGES else None}


@router.put("/directory/me/language")
async def put_language(body: LanguageIn, auth: Auth, db: Db) -> Any:
    await ids.set_setting(db, f"lang:{auth.account.id}", body.language)
    await db.commit()
    return {"language": body.language}


# --- roles (built-in and custom) ------------------------------------------------------------


class CustomRoleIn(BaseModel):
    label: str = Field(min_length=1, max_length=128)
    name: str | None = Field(default=None, max_length=64)


async def _roles_out(db: AsyncSession) -> list[Any]:
    custom = await ids.custom_roles(db)
    return [
        {"name": name, "label": label, "system": name not in custom}
        for name, label in (await ids.role_labels(db)).items()
    ]


async def _each_project(db: AsyncSession, registry: ProjectRegistry) -> list[Any]:
    out = []
    for known in (await db.execute(select(KnownProject))).scalars():
        try:
            out.append(await registry.get_project(known.uuid, db))
        except AppError:
            continue
    return out


@router.get("/directory/roles")
async def list_roles_global(auth: Auth, db: Db) -> list[Any]:
    """Every role a person can hold. Each project sets what a role may do there."""
    return await _roles_out(db)


@router.post("/directory/roles", status_code=201)
async def create_custom_role(body: CustomRoleIn, auth: Auth, db: Db, registry: Registry) -> Any:
    _admin_only(auth)
    label = body.label.strip()
    name = re.sub(r"[^a-z0-9_]+", "_", (body.name or label).strip().lower()).strip("_")[:64]
    if not name or not label:
        raise AppError("invalid_request", "A role needs a name", status_code=400)
    if await ids.is_valid_role(db, name):
        raise ConflictError(f"Role '{name}' already exists")
    db.add(CustomRole(name=name, label=label))
    await ids.audit(db, auth.account.id, "role.created", "role", name, {"label": label})
    await db.commit()
    for ctx in await _each_project(db, registry):
        async with ctx.session_factory() as pdb:
            await ids.sync_custom_roles(db, pdb)
            await pdb.commit()
    return await _roles_out(db)


@router.patch("/directory/roles/{name}")
async def rename_custom_role(
    name: str, body: CustomRoleIn, auth: Auth, db: Db, registry: Registry
) -> Any:
    _admin_only(auth)
    role = await db.get(CustomRole, name)
    if role is None:
        raise NotFoundError("role", name)
    role.label = body.label.strip() or role.label
    await ids.audit(db, auth.account.id, "role.updated", "role", name, {"label": role.label})
    await db.commit()
    for ctx in await _each_project(db, registry):
        async with ctx.session_factory() as pdb:
            await ids.sync_custom_roles(db, pdb)
            await pdb.commit()
    return await _roles_out(db)


@router.delete("/directory/roles/{name}")
async def delete_custom_role(name: str, auth: Auth, db: Db, registry: Registry) -> Any:
    """Built-in roles stay. A custom role is deleted only when nobody holds it."""
    _admin_only(auth)
    role = await db.get(CustomRole, name)
    if role is None:
        raise NotFoundError("role", name)
    held = await db.scalar(select(func.count()).where(Account.role == name))
    here = await db.scalar(select(func.count()).where(ProjectMember.role_override == name))
    if held or here:
        raise ConflictError("Give the people with this role another role first")
    for ctx in await _each_project(db, registry):
        async with ctx.session_factory() as pdb:
            local = (await pdb.execute(select(Role).where(Role.name == name))).scalar_one_or_none()
            if local is not None:
                artist = (await pdb.execute(select(Role).where(Role.name == "artist"))).scalar_one()
                await pdb.execute(
                    update(User).where(User.role_id == local.id).values(role_id=artist.id)
                )
                await pdb.delete(local)
                await pdb.commit()
    await db.execute(delete(RoleCapability).where(RoleCapability.role == name))
    await db.execute(
        delete(PermissionGrant).where(
            PermissionGrant.subject_type == "role", PermissionGrant.subject_id == name
        )
    )
    await db.delete(role)
    await ids.audit(db, auth.account.id, "role.deleted", "role", name, {})
    await db.commit()
    return await _roles_out(db)


@router.get("/directory/capabilities")
async def get_capabilities(auth: Super, db: Db) -> Any:
    labels = await ids.role_labels(db)
    return {
        "capabilities": list(CAPABILITIES),
        "roles": {r: sorted(await ids.capabilities_for(db, r)) for r in labels},
        "defaults": {r: sorted(c) for r, c in DEFAULT_CAPABILITIES.items()},
    }


@router.put("/directory/capabilities")
async def put_capability(body: CapabilityIn, auth: Auth, db: Db) -> Any:
    _admin_only(auth)
    if not await ids.is_valid_role(db, body.role) or body.capability not in CAPABILITIES:
        raise AppError("invalid_capability", "Unknown role or capability", status_code=400)
    if ids.is_super(body.role):
        raise forbid("Admin and Executive Producer always have every capability")
    row = await db.get(RoleCapability, (body.role, body.capability))
    if row is None:
        db.add(RoleCapability(role=body.role, capability=body.capability, allowed=body.allowed))
    else:
        row.allowed = body.allowed
    await ids.audit(db, auth.account.id, "capability.set", "role", body.role, body.model_dump())
    await db.commit()
    return await get_capabilities(auth, db)


@router.get("/directory/audit")
async def get_audit(
    auth: Super, db: Db, project_uuid: str | None = None, limit: int = 200
) -> list[Any]:
    stmt = select(AppAudit).order_by(AppAudit.ts.desc()).limit(max(1, min(limit, 1000)))
    if project_uuid:
        stmt = stmt.where(AppAudit.project_uuid == project_uuid)
    return [
        {
            "id": str(r.id),
            "ts": r.ts.isoformat(),
            "account_id": str(r.account_id) if r.account_id else None,
            "project_uuid": r.project_uuid,
            "action": r.action,
            "resource_type": r.resource_type,
            "resource_id": r.resource_id,
            "diff": r.diff,
        }
        for r in (await db.execute(stmt)).scalars()
    ]
