"""PDF and spreadsheet annotations (§6)."""

from __future__ import annotations

import asyncio
from datetime import UTC
from typing import Annotated, Any, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_db, get_storage
from app.core.errors import AppError, NotFoundError
from app.core.security import get_project_auth, require_not_archived
from app.models.docnote import DocNote
from app.models.project_db import FileEntry
from app.models.tasks import TaskComment
from app.models.user import User
from app.services.doc_export import Note, annotate_pdf, annotate_sheet, read_sheets
from app.services.permissions import AuthContext, assert_can, can_access_file
from app.services.streaming import content_disposition
from app.storage.base import StorageBackend

router = APIRouter(prefix="/files/{file_id}", tags=["doc-notes"])

Auth = Annotated[AuthContext, Depends(get_project_auth)]
Db = Annotated[AsyncSession, Depends(get_db)]
Storage = Annotated[StorageBackend, Depends(get_storage)]
Unit = Annotated[float, Field(ge=-0.5, le=1.5, allow_inf_nan=False)]
Color = Annotated[str, Field(pattern=r"^#[0-9a-fA-F]{6}$")]


class Rect(BaseModel):
    x: Unit
    y: Unit
    w: Unit
    h: Unit


class NoteData(BaseModel):
    rects: list[Rect] | None = Field(default=None, max_length=500)
    strokes: list[list[tuple[Unit, Unit]]] | None = Field(default=None, max_length=200)
    x: Unit | None = None
    y: Unit | None = None
    quote: str | None = Field(default=None, max_length=2000)
    row: int | None = Field(default=None, ge=0, le=1_048_575)
    col: int | None = Field(default=None, ge=0, le=16_383)


class NoteIn(BaseModel):
    kind: Literal["highlight", "draw", "note", "cell", "reply"]
    parent_id: UUID | None = None
    page: int = Field(default=1, ge=1, le=100_000)
    data: NoteData = NoteData()
    color: Color = "#facc15"
    text: str = Field(default="", max_length=10_000)
    visibility: Literal["private", "project"] = "project"


class NotePatch(BaseModel):
    color: Color | None = None
    text: str | None = Field(default=None, max_length=10_000)
    resolved: bool | None = None
    visibility: Literal["private", "project"] | None = None


def _no_clients(auth: AuthContext) -> None:
    # Clients have their own comment thread; internal notes are never shown to them.
    if auth.role.name == "client":
        raise AppError("forbidden", "Not available to clients", status_code=403)


async def _visible(db: AsyncSession, auth: AuthContext, file_id: UUID) -> list[DocNote]:
    rows = await db.execute(
        select(DocNote).where(DocNote.file_id == file_id).order_by(DocNote.created_at)
    )
    notes = [n for n in rows.scalars() if n.visibility == "project" or n.author_id == auth.user.id]
    shown = {n.id for n in notes}
    # A reply is never more visible than the note it answers.
    return [n for n in notes if n.parent_id is None or n.parent_id in shown]


async def _names(db: AsyncSession) -> dict[UUID, str]:
    return {u: n for u, n in (await db.execute(select(User.id, User.full_name))).all()}


def _out(n: DocNote, names: dict[UUID, str], auth: AuthContext) -> dict[str, Any]:
    at = n.created_at if n.created_at.tzinfo else n.created_at.replace(tzinfo=UTC)
    return {
        "id": str(n.id),
        "parent_id": str(n.parent_id) if n.parent_id else None,
        "kind": n.kind,
        "page": n.page,
        "data": n.data,
        "color": n.color,
        "text": n.text,
        "resolved": n.resolved,
        "visibility": n.visibility,
        "author": names.get(n.author_id, "(removed)") if n.author_id else "(removed)",
        "mine": n.author_id == auth.user.id,
        "created_at": at.isoformat(),
    }


async def _commentable(db: AsyncSession, auth: AuthContext, file_id: UUID) -> Any:
    _no_clients(auth)
    await require_not_archived(auth)
    _entry, task = await can_access_file(db, auth, file_id)
    await assert_can(db, auth, "task.comment", task)
    return task


async def _note(db: AsyncSession, auth: AuthContext, file_id: UUID, note_id: UUID) -> DocNote:
    n = next((x for x in await _visible(db, auth, file_id) if x.id == note_id), None)
    if n is None:
        raise NotFoundError("note", str(note_id))
    return n


@router.get("/notes")
async def list_notes(file_id: UUID, auth: Auth, db: Db) -> list[Any]:
    _no_clients(auth)
    await can_access_file(db, auth, file_id)
    names = await _names(db)
    return [_out(n, names, auth) for n in await _visible(db, auth, file_id)]


@router.post("/notes", status_code=201)
async def create_note(file_id: UUID, body: NoteIn, auth: Auth, db: Db) -> Any:
    task = await _commentable(db, auth, file_id)
    if body.kind == "reply":
        if body.parent_id is None or not body.text.strip():
            raise AppError("invalid_note", "A reply needs a note and a text", status_code=400)
        parent = await _note(db, auth, file_id, body.parent_id)
        parent_id = parent.parent_id or parent.id
        visibility, page = parent.visibility, parent.page
    else:
        parent_id, visibility, page = None, body.visibility, body.page
        d = body.data
        complete = {
            "highlight": bool(d.rects),
            "draw": bool(d.strokes),
            "note": d.x is not None and d.y is not None,
            "cell": d.row is not None and d.col is not None,
        }[body.kind]
        if not complete:
            raise AppError("invalid_note", "The annotation has no position", status_code=400)
    n = DocNote(
        file_id=file_id,
        parent_id=parent_id,
        author_id=auth.user.id,
        kind=body.kind,
        page=page,
        data=body.data.model_dump(exclude_none=True),
        color=body.color,
        text=body.text,
        visibility=visibility,
    )
    db.add(n)
    if visibility == "project" and body.text.strip():
        # Shared notes also appear in the task thread, which notifies its participants.
        db.add(
            TaskComment(
                task_id=task.id,
                author_id=auth.user.id,
                kind="comment",
                visibility="internal",
                body=body.text,
                file_id=file_id,
            )
        )
    await db.commit()
    return _out(n, await _names(db), auth)


@router.patch("/notes/{note_id}")
async def patch_note(file_id: UUID, note_id: UUID, body: NotePatch, auth: Auth, db: Db) -> Any:
    task = await _commentable(db, auth, file_id)
    n = await _note(db, auth, file_id, note_id)
    mine = n.author_id == auth.user.id
    if not mine:
        if body.model_fields_set - {"resolved"}:
            raise AppError("forbidden", "You can only edit your own notes", status_code=403)
        await assert_can(db, auth, "task.comment", task)
    if body.color is not None:
        n.color = body.color
    if body.text is not None:
        n.text = body.text
    if body.resolved is not None:
        n.resolved = body.resolved
    if body.visibility is not None and n.parent_id is None:
        n.visibility = body.visibility
        replies = await db.execute(select(DocNote).where(DocNote.parent_id == n.id))
        for r in replies.scalars():
            r.visibility = body.visibility
    await db.commit()
    return _out(n, await _names(db), auth)


@router.delete("/notes/{note_id}", status_code=204)
async def delete_note(file_id: UUID, note_id: UUID, auth: Auth, db: Db) -> Response:
    await _commentable(db, auth, file_id)
    n = await _note(db, auth, file_id, note_id)
    if n.author_id != auth.user.id and not auth.has_any_scope("entity.manage"):
        raise AppError("forbidden", "You can only delete your own notes", status_code=403)
    await db.delete(n)
    await db.commit()
    return Response(status_code=204)


async def _export_notes(db: AsyncSession, auth: AuthContext, file_id: UUID) -> list[Note]:
    names = await _names(db)
    rows = await _visible(db, auth, file_id)

    def who(n: DocNote) -> str:
        return names.get(n.author_id, "") if n.author_id else ""

    out = []
    for n in rows:
        if n.parent_id is not None:
            continue
        replies = [f"{who(r)}: {r.text}" for r in rows if r.parent_id == n.id]
        out.append(
            Note(n.kind, n.page, n.data, n.color, "\n".join([n.text, *replies]).strip(), who(n))
        )
    return out


async def _path(db: AsyncSession, auth: AuthContext, file_id: UUID, storage: Any) -> Any:
    entry, _task = await can_access_file(db, auth, file_id)
    if not storage.exists(entry.relative_path):
        raise NotFoundError("file", str(file_id))
    return entry, storage.resolve_safe(entry.relative_path)


def _attachment(data: bytes, mime: str, entry: FileEntry, ext: str) -> Response:
    name = f"{entry.filename.rsplit('.', 1)[0]}_annotated.{ext}"
    return Response(
        data,
        media_type=mime,
        headers={
            "Content-Disposition": content_disposition(name),
            "Cache-Control": "private, no-store",
        },
    )


@router.get("/annotated.pdf")
async def annotated_pdf(
    file_id: UUID, auth: Auth, db: Db, storage: Storage, flatten: bool = False
) -> Response:
    _no_clients(auth)
    entry, path = await _path(db, auth, file_id, storage)
    if not entry.filename.lower().endswith(".pdf"):
        raise AppError("unsupported", "Not a PDF", status_code=400)
    notes = await _export_notes(db, auth, file_id)
    try:
        data = await asyncio.to_thread(annotate_pdf, path, notes, flatten)
    except Exception as exc:
        raise AppError("unreadable", "This PDF cannot be rewritten", status_code=400) from exc
    return _attachment(data, "application/pdf", entry, "pdf")


@router.get("/sheets")
async def sheets(file_id: UUID, auth: Auth, db: Db, storage: Storage) -> Any:
    _entry, path = await _path(db, auth, file_id, storage)
    if path.suffix.lower() not in (".csv", ".xlsx", ".xlsm"):
        raise AppError("unsupported", "Not a spreadsheet", status_code=400)
    try:
        return await asyncio.to_thread(read_sheets, path)
    except Exception as exc:
        raise AppError("unreadable", "This spreadsheet cannot be read", status_code=400) from exc


@router.get("/annotated.xlsx")
async def annotated_xlsx(file_id: UUID, auth: Auth, db: Db, storage: Storage) -> Response:
    _no_clients(auth)
    entry, path = await _path(db, auth, file_id, storage)
    if path.suffix.lower() not in (".csv", ".xlsx", ".xlsm"):
        raise AppError("unsupported", "Not a spreadsheet", status_code=400)
    notes = await _export_notes(db, auth, file_id)
    try:
        data = await asyncio.to_thread(annotate_sheet, path, notes)
    except Exception as exc:
        raise AppError(
            "unreadable", "This spreadsheet cannot be rewritten", status_code=400
        ) from exc
    mime = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
    return _attachment(data, mime, entry, "xlsx")
