"""Share links, playlists and guest review (§7)."""

from __future__ import annotations

import base64
import hashlib
import hmac
import mimetypes
import re
import secrets
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Annotated, Any, Literal
from uuid import UUID, uuid4

from fastapi import APIRouter, BackgroundTasks, Depends, Request, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_app_db, get_format_registry, get_project_registry, get_settings_dep
from app.core.errors import AppError, NotFoundError
from app.core.project_registry import ProjectContext, ProjectRegistry
from app.core.security import (
    AccountAuth,
    build_auth_context,
    check_origin,
    client_ip_from_request,
    get_account_auth,
)
from app.core.settings import Settings
from app.formats.base import FormatRegistry
from app.models.app_db import KnownProject
from app.models.identity import Account, AccountSession, AppSetting
from app.models.project_db import Entity, FileEntry, Task
from app.models.social import ShareComment, ShareGuest, ShareItem, ShareLink
from app.services import identity_service as ids
from app.services import mail_templates, mailer, notify
from app.services.artifact_service import get_or_create_artifact
from app.services.auth_service import (
    clear_failed_logins,
    hash_password,
    is_locked_out,
    record_failed_login,
    verify_password,
)
from app.services.permissions import can_access_file
from app.services.streaming import build_ranged_file_response

router = APIRouter(tags=["share"])

Auth = Annotated[AccountAuth, Depends(get_account_auth)]
Db = Annotated[AsyncSession, Depends(get_app_db)]
Registry = Annotated[ProjectRegistry, Depends(get_project_registry)]
Config = Annotated[Settings, Depends(get_settings_dep)]
Formats = Annotated[FormatRegistry, Depends(get_format_registry)]

MAX_LIFE = timedelta(days=7)
WARN_BEFORE = timedelta(hours=24)
GUEST_COOKIE = "organum_guest"
_EMAIL = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def aware(dt: datetime) -> datetime:
    return dt if dt.tzinfo else dt.replace(tzinfo=UTC)


def clamp_expiry(created: datetime, wanted: datetime | None) -> datetime:
    """Never beyond 7 days from creation, whatever the client asks for."""
    limit = aware(created) + MAX_LIFE
    return min(aware(wanted), limit) if wanted else limit


def is_live(link: ShareLink, now: datetime | None = None) -> bool:
    now = now or datetime.now(UTC)
    limit = clamp_expiry(link.created_at, link.expires_at)
    return link.revoked_at is None and now < limit


async def _secret(db: AsyncSession) -> bytes:
    row = await db.get(AppSetting, "share.secret")
    if row is None:
        row = AppSetting(key="share.secret", value=secrets.token_hex(32))
        db.add(row)
        await db.flush()
    return bytes.fromhex(str(row.value))


async def token_for(db: AsyncSession, link_id: UUID) -> str:
    """256-bit token, recomputed on demand so that it never has to be stored."""
    mac = hmac.new(await _secret(db), link_id.bytes, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac).decode().rstrip("=")


class ItemIn(BaseModel):
    id: UUID | None = None
    file_id: UUID
    title: str = Field(default="", max_length=256)
    comment: str = ""
    related: list[int] = []  # positions inside the same playlist


class LinkIn(BaseModel):
    project_uuid: str
    title: str = Field(min_length=1, max_length=256)
    items: list[ItemIn] = Field(min_length=1, max_length=200)
    password: str = Field(min_length=6, max_length=256)
    expires_at: datetime | None = None
    allow_comments: bool = True
    allow_download: bool = False
    invite: list[str] = Field(default=[], max_length=50)


class ExtendIn(BaseModel):
    expires_at: datetime


class InviteIn(BaseModel):
    emails: list[str] = Field(min_length=1, max_length=50)


class EnterIn(BaseModel):
    """A guest must give a name before seeing or commenting: it signs comments and drawings."""

    password: str
    # At least one visible character; spaces are tidied when stored.
    name: str = Field(min_length=1, max_length=128, pattern=r"\S")
    email: str = Field(max_length=256)


class StrokeIn(BaseModel):
    """One stroke drawn on an item; same shape as the viewer's 2D annotation strokes."""

    id: str = Field(min_length=1, max_length=64)
    tool: Literal["free", "closed", "rect", "ellipse"] = "free"
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    size: float = Field(ge=0.5, le=400, allow_inf_nan=False)
    unit: Literal["image"] = "image"
    points: list[tuple[float, float]] = Field(min_length=1, max_length=4000)


class CommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=5000)
    time_sec: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    page: int | None = Field(default=None, ge=1)
    drawing: list[StrokeIn] | None = Field(default=None, max_length=200)


@asynccontextmanager
async def _as_creator(
    db: AsyncSession, registry: ProjectRegistry, account: Account, project_uuid: str
) -> AsyncIterator[tuple[Any, AsyncSession, ProjectContext]]:
    """Project session filtered by the creator's rights: a link never shows more than them."""
    auth = await build_auth_context(db, registry, account, AccountSession(), project_uuid)
    ctx = await registry.get_project(project_uuid, db)

    hidden = {e for e, level in auth.entity_levels.items() if level == 0}

    async with ctx.session_factory() as pdb:
        pdb.sync_session.info["request_state"] = SimpleNamespace(hidden_entity_ids=hidden)
        yield auth, pdb, ctx


async def _file(auth: Any, pdb: AsyncSession, file_id: UUID) -> tuple[FileEntry, Task]:
    entry, task = await can_access_file(pdb, auth, file_id)
    ent = await pdb.get(Entity, task.entity_id)
    if ent is None or ent.archived_at is not None:
        raise NotFoundError("file", str(file_id))
    return entry, task


def _fps(entry: FileEntry) -> float:
    """Frame rate of a video, to turn a comment's time into a frame; 24 when unknown."""
    probe = entry.probe_json or {}
    candidates: list[Any] = [probe.get("fps")]
    candidates += [s.get("fps") for s in probe.get("streams", []) if isinstance(s, dict)]
    for value in candidates:
        if isinstance(value, int | float) and 0 < value < 1000:
            return float(value)
    return 24.0


def _kind(entry: FileEntry) -> str:
    ext = entry.filename.rsplit(".", 1)[-1].lower()
    if entry.is_sequence:
        return "preview"
    if entry.media_kind == "video" or ext in ("mp4", "mov", "webm", "mkv", "avi"):
        return "video"
    if ext in ("png", "jpg", "jpeg", "webp", "gif"):
        return "image"
    if ext == "pdf":
        return "pdf"
    if ext in ("txt", "md", "fountain", "csv", "json", "yaml", "yml", "fdx"):
        return "text"
    if ext in ("mp3", "wav", "ogg", "flac"):
        return "audio"
    return "preview"


async def _items_out(
    db: AsyncSession, registry: ProjectRegistry, link: ShareLink
) -> list[dict[str, Any]]:
    creator = await db.get(Account, link.created_by)
    if creator is None or not creator.active:
        return []
    rows = await db.execute(
        select(ShareItem).where(ShareItem.link_id == link.id).order_by(ShareItem.position)
    )
    out: list[dict[str, Any]] = []
    try:
        async with _as_creator(db, registry, creator, link.project_uuid) as (auth, pdb, _ctx):
            for it in rows.scalars():
                try:
                    entry, task = await _file(auth, pdb, it.file_id)
                except AppError:
                    continue  # deleted, hidden or no longer visible to the creator
                out.append(
                    {
                        "id": str(it.id),
                        "title": it.title or entry.filename,
                        "filename": entry.filename,
                        "kind": _kind(entry),
                        "comment": it.comment,
                        "related": it.related,
                        "file_id": str(it.file_id),
                        "task_id": str(task.id),
                        "fps": _fps(entry),
                    }
                )
    except AppError:
        return []
    visible = {o["id"] for o in out}
    for o in out:
        o["related"] = [r for r in o["related"] if r in visible]
    return out


async def _link_out(
    db: AsyncSession, registry: ProjectRegistry, link: ShareLink, cfg: Settings
) -> dict[str, Any]:
    creator = await db.get(Account, link.created_by)
    project = await db.get(KnownProject, link.project_uuid)
    return {
        "id": str(link.id),
        "project_uuid": link.project_uuid,
        "project_title": project.name if project else "",
        "title": link.title,
        "created_by": creator.display_name if creator else "",
        "created_at": aware(link.created_at).isoformat(),
        "expires_at": clamp_expiry(link.created_at, link.expires_at).isoformat(),
        "max_expires_at": (aware(link.created_at) + MAX_LIFE).isoformat(),
        "revoked": link.revoked_at is not None,
        "live": is_live(link),
        "allow_comments": link.allow_comments,
        "allow_download": link.allow_download,
        "invited": link.invited,
        "items": await _items_out(db, registry, link),
        "url": f"{cfg.public_url.rstrip('/')}/review/{await token_for(db, link.id)}",
    }


async def _own_link(db: AsyncSession, auth: AccountAuth, link_id: UUID) -> ShareLink:
    link = await db.get(ShareLink, link_id)
    if link is None or not await ids.can_access_project(db, auth.account, link.project_uuid):
        raise NotFoundError("share link", str(link_id))
    if link.created_by != auth.account.id and not auth.is_super:
        raise NotFoundError("share link", str(link_id))
    return link


async def _invite(
    db: AsyncSession, link: ShareLink, emails: list[str], cfg: Settings, bg: BackgroundTasks
) -> bool:
    clean = list(dict.fromkeys(e.strip() for e in emails if e.strip()))
    if any(not _EMAIL.match(e) for e in clean):
        raise AppError("invalid_email", "One of the addresses is not valid", status_code=400)
    link.invited = sorted({*link.invited, *clean})
    smtp = await mailer.load_config(db)
    if smtp is None:
        return False
    url = f"{cfg.public_url.rstrip('/')}/review/{await token_for(db, link.id)}"
    until = clamp_expiry(link.created_at, link.expires_at).strftime("%Y-%m-%d %H:%M UTC")
    # The password travels separately, never in the same email as the link.
    body, html = mail_templates.render(
        title=f"Review: {link.title}",
        text=f"You have been invited to review '{link.title}'.\n\n"
        f"The link works until {until}. The sender will give you the password.",
        button="Open the review",
        link=url,
        footer="You get this email because someone shared a review with you.",
    )
    for e in clean:
        bg.add_task(mailer.send_quietly, smtp, e, f"Review: {link.title}", body, html)
    return True


async def _audit(
    db: AsyncSession, link: ShareLink, action: str, who: UUID | None, diff: Any = None
) -> None:
    await ids.audit(db, who, f"share.{action}", "share", link.id, diff or {}, link.project_uuid)


@router.get("/share/links")
async def list_links(auth: Auth, db: Db, registry: Registry, cfg: Config) -> list[Any]:
    uuids = [p.uuid for p in await ids.accessible_projects(db, auth.account)]
    stmt = select(ShareLink).where(ShareLink.project_uuid.in_(uuids))
    if not auth.is_super:
        stmt = stmt.where(ShareLink.created_by == auth.account.id)
    rows = (await db.execute(stmt.order_by(ShareLink.created_at.desc()))).scalars().all()
    out = [await _link_out(db, registry, r, cfg) for r in rows]
    await db.commit()
    return out


@router.post("/share/links", status_code=201)
async def create_link(
    body: LinkIn, auth: Auth, db: Db, registry: Registry, cfg: Config, bg: BackgroundTasks
) -> Any:
    if not await ids.can_access_project(db, auth.account, body.project_uuid):
        raise NotFoundError("project", body.project_uuid)
    member = await ids.get_member(db, body.project_uuid, auth.account.id)
    caps = await ids.member_capabilities(db, auth.account, member)
    if "share.create" not in caps:
        raise AppError("forbidden", "You cannot create share links", status_code=403)
    now = datetime.now(UTC)
    expires = clamp_expiry(now, body.expires_at)
    if expires <= now:
        raise AppError("invalid_expiry", "The expiry date is in the past", status_code=400)
    async with _as_creator(db, registry, auth.account, body.project_uuid) as (pa, pdb, _ctx):
        for it in body.items:
            await _file(pa, pdb, it.file_id)
    link_id = uuid4()
    token = await token_for(db, link_id)
    link = ShareLink(
        id=link_id,
        token_hash=ids.hash_token(token),
        project_uuid=body.project_uuid,
        title=body.title.strip(),
        created_by=auth.account.id,
        created_at=now,
        expires_at=expires,
        password_hash=hash_password(body.password),
        allow_comments=body.allow_comments,
        allow_download=body.allow_download,
        invited=[],
    )
    db.add(link)
    await db.flush()
    item_ids = [uuid4() for _ in body.items]
    for n, it in enumerate(body.items):
        db.add(
            ShareItem(
                id=item_ids[n],
                link_id=link.id,
                file_id=it.file_id,
                position=n,
                title=it.title.strip(),
                comment=it.comment,
                related=[str(item_ids[r]) for r in it.related if 0 <= r < len(item_ids) and r != n],
            )
        )
    sent = await _invite(db, link, body.invite, cfg, bg) if body.invite else False
    await _audit(db, link, "created", auth.account.id, {"items": len(body.items)})
    await db.commit()
    return {**await _link_out(db, registry, link, cfg), "emails_sent": sent}


@router.post("/share/links/{link_id}/invite")
async def invite(
    link_id: UUID, body: InviteIn, auth: Auth, db: Db, cfg: Config, bg: BackgroundTasks
) -> Any:
    link = await _own_link(db, auth, link_id)
    if not is_live(link):
        raise AppError("expired", "This link is no longer active", status_code=400)
    sent = await _invite(db, link, body.emails, cfg, bg)
    await _audit(db, link, "invited", auth.account.id, {"count": len(body.emails)})
    await db.commit()
    return {"emails_sent": sent}


@router.post("/share/links/{link_id}/revoke", status_code=204)
async def revoke(link_id: UUID, auth: Auth, db: Db) -> Response:
    link = await _own_link(db, auth, link_id)
    if link.revoked_at is None:
        link.revoked_at = datetime.now(UTC)
        await _audit(db, link, "revoked", auth.account.id)
        await db.commit()
    return Response(status_code=204)


@router.post("/share/links/{link_id}/extend")
async def extend(
    link_id: UUID, body: ExtendIn, auth: Auth, db: Db, registry: Registry, cfg: Config
) -> Any:
    link = await _own_link(db, auth, link_id)
    if link.revoked_at is not None:
        raise AppError("revoked", "A revoked link cannot be extended", status_code=400)
    new = clamp_expiry(link.created_at, body.expires_at)
    if new <= datetime.now(UTC):
        raise AppError(
            "invalid_expiry",
            "A link cannot live more than 7 days from its creation",
            status_code=400,
        )
    link.expires_at, link.warned_at, link.expired_at = new, None, None
    await _audit(db, link, "extended", auth.account.id, {"until": new.isoformat()})
    await db.commit()
    return await _link_out(db, registry, link, cfg)


async def _comments(db: AsyncSession, item_ids: list[UUID]) -> list[Any]:
    rows = await db.execute(
        select(ShareComment)
        .where(ShareComment.item_id.in_(item_ids))
        .order_by(ShareComment.created_at)
    )
    return [
        {
            "id": str(c.id),
            "item_id": str(c.item_id),
            "author": c.author,
            "guest": c.account_id is None,
            "body": c.body,
            "time_sec": c.time_sec,
            "page": c.page,
            "drawing": c.drawing or [],
            "imported": c.imported_at is not None,
            "created_at": aware(c.created_at).isoformat(),
        }
        for c in rows.scalars()
    ]


@router.get("/share/links/{link_id}/comments")
async def link_comments(link_id: UUID, auth: Auth, db: Db) -> list[Any]:
    link = await _own_link(db, auth, link_id)
    rows = await db.execute(select(ShareItem.id).where(ShareItem.link_id == link.id))
    return await _comments(db, list(rows.scalars()))


@router.post("/share/comments/{comment_id}/imported")
async def mark_imported(comment_id: UUID, auth: Auth, db: Db) -> Any:
    """Remember that a guest comment was copied into its task's comments (by the link owner)."""
    comment = await db.get(ShareComment, comment_id)
    item = await db.get(ShareItem, comment.item_id) if comment is not None else None
    if comment is None or item is None:
        raise NotFoundError("share comment", str(comment_id))
    link = await _own_link(db, auth, item.link_id)
    if comment.imported_at is None:
        comment.imported_at = datetime.now(UTC)
        await _audit(db, link, "comment_imported", auth.account.id, {"comment": str(comment.id)})
        await db.commit()
    rows = await _comments(db, [item.id])
    return next(c for c in rows if c["id"] == str(comment.id))


@router.get("/share/files/{project_uuid}/{file_id}/guest-comments")
async def file_guest_comments(
    project_uuid: str, file_id: UUID, auth: Auth, db: Db, registry: Registry
) -> list[Any]:
    """Guest comments of one file, for the item's own comment thread."""
    async with _as_creator(db, registry, auth.account, project_uuid) as (pa, pdb, _ctx):
        if pa.role.name == "client":
            return []
        await _file(pa, pdb, file_id)
    rows = await db.execute(
        select(ShareItem.id)
        .join(ShareLink, ShareLink.id == ShareItem.link_id)
        .where(ShareItem.file_id == file_id, ShareLink.project_uuid == project_uuid)
    )
    return await _comments(db, list(rows.scalars()))


# --- guests -----------------------------------------------------------------------------------


def _gone() -> AppError:
    return AppError("not_found", "This link does not exist or is no longer active", status_code=404)


async def _live_link(db: AsyncSession, token: str) -> ShareLink:
    link = (
        await db.execute(select(ShareLink).where(ShareLink.token_hash == ids.hash_token(token)))
    ).scalar_one_or_none()
    if link is None or not is_live(link):
        raise _gone()
    return link


async def _guest(request: Request, db: AsyncSession, token: str) -> tuple[ShareLink, ShareGuest]:
    """The guest session is valid for one link only, and dies with it."""
    link = await _live_link(db, token)
    raw = request.cookies.get(GUEST_COOKIE, "")
    guest = (
        await db.execute(
            select(ShareGuest).where(
                ShareGuest.session_hash == ids.hash_token(raw), ShareGuest.link_id == link.id
            )
        )
    ).scalar_one_or_none()
    if guest is None:
        raise AppError("guest_login", "Enter the password to open this link", status_code=403)
    return link, guest


@router.post("/guest/{token}/enter", status_code=204)
async def guest_enter(token: str, body: EnterIn, request: Request, db: Db, cfg: Config) -> Response:
    check_origin(request, cfg)
    link = await _live_link(db, token)
    ip, key = client_ip_from_request(request), str(link.id)
    if is_locked_out("share", key, ip) or is_locked_out("share", key, "*"):
        raise AppError("locked", "Too many attempts, try again later", status_code=429)
    if not verify_password(link.password_hash, body.password):
        record_failed_login("share", key, ip, max_attempts=5, lockout_minutes=15)
        record_failed_login("share", key, "*", max_attempts=50, lockout_minutes=15)
        raise AppError("wrong_password", "Wrong password", status_code=403)
    email = body.email.strip()
    name = " ".join(body.name.split())
    if not _EMAIL.match(email) or not name:
        raise AppError("invalid_email", "Enter your name and a valid email", status_code=400)
    clear_failed_logins("share", key, ip)
    raw = secrets.token_urlsafe(32)
    db.add(
        ShareGuest(
            link_id=link.id,
            name=name,
            email=email,
            session_hash=ids.hash_token(raw),
        )
    )
    await _audit(db, link, "opened", None, {"guest": name})
    await db.commit()
    response = Response(status_code=204)
    response.set_cookie(
        GUEST_COOKIE,
        raw,
        max_age=int(MAX_LIFE.total_seconds()),
        httponly=True,
        samesite="strict",
        secure=cfg.environment.lower() == "production",
        path=f"/api/v1/guest/{token}",
    )
    return response


@router.get("/guest/{token}")
async def guest_view(token: str, request: Request, db: Db, registry: Registry) -> Any:
    link, guest = await _guest(request, db, token)
    items = await _items_out(db, registry, link)
    for i in items:
        for internal in ("file_id", "task_id", "fps"):
            i.pop(internal)  # internal ids never leave the app
    return {
        "title": link.title,
        "expires_at": clamp_expiry(link.created_at, link.expires_at).isoformat(),
        "allow_comments": link.allow_comments,
        "allow_download": link.allow_download,
        "me": guest.name,
        "items": items,
        "comments": await _comments(db, [UUID(i["id"]) for i in items]),
    }


async def _guest_item(
    db: AsyncSession, link: ShareLink, item_id: UUID
) -> tuple[ShareItem, Account]:
    item = await db.get(ShareItem, item_id)
    creator = await db.get(Account, link.created_by)
    if item is None or item.link_id != link.id or creator is None or not creator.active:
        raise _gone()
    return item, creator


@router.get("/guest/{token}/items/{item_id}/{what}")
async def guest_media(
    token: str,
    item_id: UUID,
    what: str,
    request: Request,
    db: Db,
    registry: Registry,
    formats: Formats,
) -> Response:
    """`view` streams a browser-playable rendition, `download` the original when allowed."""
    link, _g = await _guest(request, db, token)
    if what not in ("view", "thumbnail", "download"):
        raise _gone()
    if what == "download" and not link.allow_download:
        raise AppError("forbidden", "Downloads are disabled for this link", status_code=403)
    item, creator = await _guest_item(db, link, item_id)
    try:
        async with _as_creator(db, registry, creator, link.project_uuid) as (auth, pdb, ctx):
            entry, _task = await _file(auth, pdb, item.file_id)
            kind = _kind(entry)
            if what == "thumbnail" or (what == "view" and kind == "preview"):
                art = await get_or_create_artifact(
                    pdb, ctx.storage, ctx.cache_storage, formats, entry.id, "thumbnail", {}
                )
                res = build_ranged_file_response(
                    request, ctx.cache_storage, art.storage_key, art.cache_key, "image/png"
                )
            elif what == "view" and kind == "video":
                try:
                    art = await get_or_create_artifact(
                        pdb, ctx.storage, ctx.cache_storage, formats, entry.id, "proxy_video", {}
                    )
                    res = build_ranged_file_response(
                        request, ctx.cache_storage, art.storage_key, art.cache_key, art.mime_type
                    )
                except AppError:
                    res = build_ranged_file_response(
                        request, ctx.storage, entry.relative_path, entry.sha256, "video/mp4"
                    )
            else:
                mime = mimetypes.guess_type(entry.filename)[0] or "application/octet-stream"
                if what == "view" and kind == "text":
                    mime = "text/plain; charset=utf-8"
                res = build_ranged_file_response(
                    request,
                    ctx.storage,
                    entry.relative_path,
                    entry.sha256,
                    mime,
                    download_name=entry.filename if what == "download" else None,
                )
    except NotFoundError as exc:
        raise _gone() from exc
    # Nothing may outlive the link in a cache, and no file can run as a page on this origin.
    res.headers["Cache-Control"] = "private, no-store"
    res.headers["X-Content-Type-Options"] = "nosniff"
    res.headers["Content-Security-Policy"] = "sandbox; default-src 'none'"
    return res


@router.post("/guest/{token}/items/{item_id}/comments", status_code=201)
async def guest_comment(
    token: str,
    item_id: UUID,
    body: CommentIn,
    request: Request,
    db: Db,
    registry: Registry,
    cfg: Config,
) -> Any:
    check_origin(request, cfg)
    link, guest = await _guest(request, db, token)
    if not link.allow_comments:
        raise AppError("forbidden", "Comments are disabled for this link", status_code=403)
    if is_locked_out("share-comment", str(guest.id), "*"):
        raise AppError("locked", "Too many comments, try again later", status_code=429)
    record_failed_login("share-comment", str(guest.id), "*", max_attempts=60, lockout_minutes=15)
    item, creator = await _guest_item(db, link, item_id)
    try:
        async with _as_creator(db, registry, creator, link.project_uuid) as (auth, pdb, _ctx):
            entry, task = await _file(auth, pdb, item.file_id)
            people = {a.id: a for a in await notify.participants(db, pdb, link.project_uuid, task)}
    except NotFoundError as exc:
        raise _gone() from exc
    db.add(
        ShareComment(
            item_id=item.id,
            guest_id=guest.id,
            author=guest.name,
            body=body.body,
            time_sec=body.time_sec,
            page=body.page,
            drawing=[s.model_dump() for s in body.drawing] if body.drawing else None,
        )
    )
    people[creator.id] = creator
    for account in people.values():
        if await notify.can_see(
            db,
            registry,
            account,
            link.project_uuid,
            entity_id=task.entity_id,
            task_id=task.id,
            internal_comment=True,
        ):
            await notify.send(
                db,
                [account],
                notify.Message(
                    "guest_comment",
                    link.project_uuid,
                    f"{guest.name} (guest) commented on {item.title or entry.filename}",
                    body.body,
                    f"/tasks?task={task.id}",
                    str(task.entity_id),
                    str(task.id),
                    guest.name,
                ),
            )
    await _audit(db, link, "commented", None, {"guest": guest.name, "item": str(item.id)})
    await db.commit()
    return (await _comments(db, [item.id]))[-1]


# --- periodic ----------------------------------------------------------------------------------


async def sweep(db: AsyncSession, cfg: Settings, now: datetime | None = None) -> None:
    """Warn 24 h before expiry, and close links that expired."""
    now = now or datetime.now(UTC)
    smtp = await mailer.load_config(db)
    rows = await db.execute(
        select(ShareLink).where(ShareLink.revoked_at.is_(None), ShareLink.expired_at.is_(None))
    )
    for link in rows.scalars().all():
        until = clamp_expiry(link.created_at, link.expires_at)
        creator = await db.get(Account, link.created_by)
        if now >= until:
            link.expired_at = now
            await _audit(db, link, "expired", None)
            continue
        if link.warned_at is not None or until - now > WARN_BEFORE:
            continue
        link.warned_at = now
        if creator is not None:
            await notify.send(
                db,
                [creator],
                notify.Message(
                    "share_expiry",
                    link.project_uuid,
                    f"Share link '{link.title}' expires soon",
                    until.strftime("%Y-%m-%d %H:%M UTC"),
                    "/share",
                ),
            )
        if smtp is not None:
            text = f"The review '{link.title}' stops working on {until:%Y-%m-%d %H:%M} UTC."
            to = [*link.invited, *([creator.email] if creator and creator.email else [])]
            plain, html = mail_templates.render(title=f"Expires soon: {link.title}", text=text)
            for e in dict.fromkeys(to):
                await mailer.send_quietly(smtp, e, f"Expires soon: {link.title}", plain, html)
    await db.commit()
