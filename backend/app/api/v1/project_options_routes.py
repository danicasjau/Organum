"""Project options kept in app.db: entity types and department presets."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.deps import get_app_db
from app.core.security import get_project_auth, require
from app.services import identity_service as ids
from app.services.permissions import AuthContext

router = APIRouter(tags=["project-options"])

Db = Annotated[AsyncSession, Depends(get_app_db)]


def _entity_key(project_uuid: str) -> str:
    return f"entity_options:{project_uuid}"


class EntityOptions(BaseModel):
    """Entity types offered in New entity, and the departments each type starts with."""

    types: list[str] = Field(default_factory=list, max_length=200)
    presets: dict[str, list[str]] = Field(default_factory=dict)


def _clean_options(body: EntityOptions) -> dict[str, Any]:
    types: list[str] = []
    for raw in body.types:
        name = raw.strip()[:64]
        if name and name.lower() not in {t.lower() for t in types}:
            types.append(name)
    presets = {t: list(dict.fromkeys(str(d) for d in body.presets.get(t, [])))[:100] for t in types}
    return {"types": types, "presets": presets}


@router.get("/options/entities", response_model=EntityOptions)
async def get_entity_options(
    project_uuid: str,
    _auth: Annotated[AuthContext, Depends(get_project_auth)],
    app_db: Db,
) -> EntityOptions:
    value = await ids.get_setting(app_db, _entity_key(project_uuid))
    return EntityOptions.model_validate(value or {})


@router.put("/options/entities", response_model=EntityOptions)
async def put_entity_options(
    project_uuid: str,
    body: EntityOptions,
    auth: Annotated[AuthContext, Depends(require("entity.manage", write=True))],
    app_db: Db,
) -> EntityOptions:
    clean = _clean_options(body)
    await ids.set_setting(app_db, _entity_key(project_uuid), clean)
    await ids.audit(
        app_db,
        auth.account.id,
        "project.entity_options",
        "project",
        project_uuid,
        clean,
        project_uuid,
    )
    await app_db.commit()
    return EntityOptions.model_validate(clean)
