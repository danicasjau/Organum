"""Cost Control (data/app.db). Amounts are integer cents."""

from __future__ import annotations

import uuid
from datetime import date as Day  # noqa: N812 - fields called `date` shadow the type
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    Date,
    DateTime,
    Float,
    ForeignKey,
    Integer,
    String,
    Text,
    UniqueConstraint,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TimestampMixin, utc_now
from app.models.app_db import AppBase


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


def _fk(target: str) -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, ForeignKey(target, ondelete="CASCADE"), index=True)


class CostScope(TimestampMixin, AppBase):
    """Cost data of one project and one production studio (studio)."""

    __tablename__ = "cost_scopes"
    __table_args__ = (UniqueConstraint("project_uuid", "studio_id", name="uq_cost_scope"),)

    id: Mapped[uuid.UUID] = _pk()
    project_uuid: Mapped[str] = mapped_column(
        String(36), ForeignKey("known_projects.uuid", ondelete="CASCADE"), index=True
    )
    studio_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("studios.id", ondelete="RESTRICT")
    )
    total_budget: Mapped[int] = mapped_column(BigInteger, default=0)
    # Optional: what the team expects to spend each month ("YYYY-MM" -> cents).
    projection: Mapped[dict[str, int]] = mapped_column(JSON, default=dict)
    master_version_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)


class CostSource(TimestampMixin, AppBase):
    __tablename__ = "cost_sources"

    id: Mapped[uuid.UUID] = _pk()
    scope_id: Mapped[uuid.UUID] = _fk("cost_scopes.id")
    rev: Mapped[int] = mapped_column(Integer, default=1)
    name: Mapped[str] = mapped_column(String(256))
    origin: Mapped[str] = mapped_column(String(8), default="public")
    expected: Mapped[int] = mapped_column(BigInteger, default=0)
    granted: Mapped[int] = mapped_column(BigInteger, default=0)
    notes: Mapped[str] = mapped_column(Text, default="")
    incentive_base: Mapped[int] = mapped_column(BigInteger, default=0)
    incentive_pct: Mapped[float] = mapped_column(Float, default=0.0)
    incentive_claimed: Mapped[int] = mapped_column(BigInteger, default=0)
    bindings: Mapped[list[dict[str, str]]] = mapped_column(JSON, default=list)


class CostDate(AppBase):
    __tablename__ = "cost_dates"

    id: Mapped[uuid.UUID] = _pk()
    source_id: Mapped[uuid.UUID] = _fk("cost_sources.id")
    label: Mapped[str] = mapped_column(String(256), default="")
    start: Mapped[Day | None] = mapped_column(Date)  # start of the preparation window
    date: Mapped[Day] = mapped_column(Date)


class CostRequirement(AppBase):
    __tablename__ = "cost_requirements"

    id: Mapped[uuid.UUID] = _pk()
    date_id: Mapped[uuid.UUID] = _fk("cost_dates.id")
    kind: Mapped[str] = mapped_column(String(16))  # department | entity
    target_id: Mapped[str] = mapped_column(String(36))
    status: Mapped[str] = mapped_column(String(32), default="APP")
    depends_on: Mapped[uuid.UUID | None] = mapped_column(Uuid)


class CostItem(TimestampMixin, AppBase):
    __tablename__ = "cost_items"

    id: Mapped[uuid.UUID] = _pk()
    scope_id: Mapped[uuid.UUID] = _fk("cost_scopes.id")
    rev: Mapped[int] = mapped_column(Integer, default=1)
    name: Mapped[str] = mapped_column(String(256))
    type: Mapped[str] = mapped_column(String(16), default="one_time")
    start: Mapped[Day] = mapped_column(Date)
    end: Mapped[Day | None] = mapped_column(Date)
    amount: Mapped[int] = mapped_column(BigInteger, default=0)
    monthly: Mapped[int] = mapped_column(BigInteger, default=0)
    paid: Mapped[bool] = mapped_column(Boolean, default=False)
    description: Mapped[str] = mapped_column(Text, default="")
    tags: Mapped[list[str]] = mapped_column(JSON, default=list)
    task_id: Mapped[str | None] = mapped_column(String(36))
    # Entities (project database ids) this cost pays for.
    entities: Mapped[list[str]] = mapped_column(JSON, default=list)


class CostEventuality(AppBase):
    __tablename__ = "cost_eventualities"

    id: Mapped[uuid.UUID] = _pk()
    item_id: Mapped[uuid.UUID] = _fk("cost_items.id")
    delta: Mapped[int] = mapped_column(BigInteger)
    date: Mapped[Day | None] = mapped_column(Date)
    reason: Mapped[str] = mapped_column(Text, default="")


class CostAttachment(AppBase):
    __tablename__ = "cost_attachments"

    id: Mapped[uuid.UUID] = _pk()
    item_id: Mapped[uuid.UUID] = _fk("cost_items.id")
    eventuality_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("cost_eventualities.id", ondelete="CASCADE")
    )
    name: Mapped[str] = mapped_column(String(255))
    file: Mapped[str] = mapped_column(String(255))
    mime: Mapped[str] = mapped_column(String(64))
    size: Mapped[int] = mapped_column(Integer)


class CostTag(AppBase):
    __tablename__ = "cost_tags"

    name: Mapped[str] = mapped_column(String(64), primary_key=True)


class CostVersion(AppBase):
    """Immutable snapshot: there is no update path for `snapshot`."""

    __tablename__ = "cost_versions"
    __table_args__ = (UniqueConstraint("scope_id", "number", name="uq_cost_version"),)

    id: Mapped[uuid.UUID] = _pk()
    scope_id: Mapped[uuid.UUID] = _fk("cost_scopes.id")
    number: Mapped[int] = mapped_column(Integer)
    label: Mapped[str] = mapped_column(String(256), default="")
    snapshot: Mapped[dict[str, Any]] = mapped_column(JSON)
    created_by: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utc_now)
