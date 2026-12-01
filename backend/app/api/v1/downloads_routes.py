"""Downloads: a product version (or a task's master/latest version) as one ZIP."""

from __future__ import annotations

import asyncio
import re
import tempfile
import zipfile
from collections.abc import Iterator
from pathlib import Path
from typing import IO, Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_db, get_project_context
from app.core.errors import AppError, NotFoundError
from app.core.project_registry import ProjectContext
from app.core.security import get_project_auth
from app.models.project_db import ProductVersion
from app.services.permissions import AuthContext, assert_can, client_shared_version_ids
from app.services.publish_service import load_task_with_product
from app.services.streaming import content_disposition

router = APIRouter(tags=["downloads"])

_MAX_ZIP_BYTES = 20 * 1024 * 1024 * 1024  # 20 GB of source data per download


def _safe(name: str) -> str:
    return re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("_") or "download"


def _build_zip(src_dir: Path, arc_root: str) -> IO[bytes]:
    """ZIP a version folder (stored: media is already compressed) into a spooled temp file."""
    out: IO[bytes] = tempfile.SpooledTemporaryFile(max_size=32 * 1024 * 1024)  # noqa: SIM115
    total = 0
    with zipfile.ZipFile(out, "w", compression=zipfile.ZIP_STORED, allowZip64=True) as zf:
        for path in sorted(src_dir.rglob("*")):
            if not path.is_file() or path.is_symlink():
                continue
            total += path.stat().st_size
            if total > _MAX_ZIP_BYTES:
                raise AppError("export_too_large", "Version is too large to download as ZIP", 413)
            zf.write(path, f"{arc_root}/{path.relative_to(src_dir).as_posix()}")
    out.seek(0)
    return out


def _stream(fh: IO[bytes]) -> Iterator[bytes]:
    try:
        while chunk := fh.read(256 * 1024):
            yield chunk
    finally:
        fh.close()


async def _zip_response(
    ctx: ProjectContext, task_code: str, version: ProductVersion
) -> StreamingResponse:
    root = ctx.production_dir.resolve()
    src = (root / version.rel_path).resolve()
    try:
        src.relative_to(root)
    except ValueError as exc:
        raise NotFoundError("product_version", str(version.id)) from exc
    if not src.is_dir():
        raise NotFoundError("product_version", str(version.id))
    arc_root = f"{_safe(task_code)}_{_safe(version.label)}"
    fh = await asyncio.to_thread(_build_zip, src, arc_root)
    return StreamingResponse(
        _stream(fh),
        media_type="application/zip",
        headers={"Content-Disposition": content_disposition(f"{arc_root}.zip")},
    )


async def _allowed_version(
    db: AsyncSession, auth: AuthContext, task_id: UUID, version_id: UUID | None
) -> tuple[str, ProductVersion]:
    task, product = await load_task_with_product(db, task_id)
    versions = list(product.versions)
    if auth.role.name == "client":
        shared = await client_shared_version_ids(db, auth.user.company_id)
        versions = [v for v in versions if v.id in shared]
        if not versions:
            raise NotFoundError("task", str(task_id))
    else:
        await assert_can(db, auth, "product.view", task)
    if version_id is not None:
        found = next((v for v in versions if v.id == version_id), None)
        if found is None:
            raise NotFoundError("product_version", str(version_id))
        return task.task_code, found
    if not versions:
        raise NotFoundError("product_version", "none published")
    master = next((v for v in versions if v.id == product.master_version_id), None)
    latest = max(versions, key=lambda v: v.version_number)
    return task.task_code, master or latest


@router.get("/tasks/{task_id}/product/versions/{version_id}/download")
async def download_product_version(
    task_id: UUID,
    version_id: UUID,
    auth: Annotated[AuthContext, Depends(get_project_auth)],
    ctx: Annotated[ProjectContext, Depends(get_project_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> StreamingResponse:
    """Every file of one product version, as ``<TASK>_<vNNNN>.zip``."""
    task_code, version = await _allowed_version(db, auth, task_id, version_id)
    await db.commit()
    return await _zip_response(ctx, task_code, version)


@router.get("/tasks/{task_id}/download")
async def download_task(
    task_id: UUID,
    auth: Annotated[AuthContext, Depends(get_project_auth)],
    ctx: Annotated[ProjectContext, Depends(get_project_context)],
    db: Annotated[AsyncSession, Depends(get_db)],
) -> StreamingResponse:
    """The task's product: its master (starred) version, else the newest one, as a ZIP."""
    task_code, version = await _allowed_version(db, auth, task_id, None)
    await db.commit()
    return await _zip_response(ctx, task_code, version)
