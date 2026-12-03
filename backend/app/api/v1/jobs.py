from __future__ import annotations

import json
from collections.abc import AsyncIterator
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends
from sqlalchemy.ext.asyncio import AsyncSession
from sse_starlette.sse import EventSourceResponse

from app.core.deps import get_app_db, get_job_runner
from app.core.errors import NotFoundError
from app.core.security import get_current_auth
from app.jobs.base import JobRunner
from app.services.permissions import AuthContext

router = APIRouter(prefix="/jobs", tags=["jobs"])


@router.get("/{job_id}/events")
async def stream_job_events(
    job_id: UUID,
    _auth: Annotated[AuthContext, Depends(get_current_auth)],
    runner: Annotated[JobRunner, Depends(get_job_runner)],
    app_db: Annotated[AsyncSession, Depends(get_app_db)],
) -> EventSourceResponse:
    if runner.get_status(job_id) is None:
        raise NotFoundError("job", str(job_id))
    # The session the sign-in check used is not needed while the stream is open.
    await app_db.close()

    async def event_generator() -> AsyncIterator[dict[str, str]]:
        async for ev in runner.subscribe(job_id):
            yield {
                "event": ev.status,
                "data": json.dumps(
                    {
                        "job_id": str(ev.job_id),
                        "status": ev.status,
                        "progress": ev.progress,
                        "message": ev.message,
                        "result": ev.result,
                        "error": ev.error,
                    }
                ),
            }

    return EventSourceResponse(event_generator())


@router.post("/{job_id}/cancel")
async def cancel_job(
    job_id: UUID,
    _auth: Annotated[AuthContext, Depends(get_current_auth)],
    runner: Annotated[JobRunner, Depends(get_job_runner)],
) -> dict[str, bool]:
    cancelled = await runner.cancel(job_id)
    return {"cancelled": cancelled}
