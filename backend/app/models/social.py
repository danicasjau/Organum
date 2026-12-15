"""Share links, guests and notifications (data/app.db)."""

from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    Boolean,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import utc_now
from app.models.app_db import AppBase

_TS = DateTime(timezone=True)


def _pk() -> Mapped[uuid.UUID]:
    return mapped_column(Uuid, primary_key=True, default=uuid.uuid4)


class ShareLink(AppBase):
    """The URL token is derived from the id with a server secret; only its hash is stored."""

    __tablename__ = "share_links"

    id: Mapped[uuid.UUID] = _pk()
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    project_uuid: Mapped[str] = mapped_column(
        String(36), ForeignKey("known_projects.uuid", ondelete="CASCADE"), index=True
    )
    title: Mapped[str] = mapped_column(String(256))
    created_by: Mapped[uuid.UUID] = mapped_column(Uuid, ForeignKey("accounts.id"))
    created_at: Mapped[datetime] = mapped_column(_TS, default=utc_now)
    expires_at: Mapped[datetime] = mapped_column(_TS)
    revoked_at: Mapped[datetime | None] = mapped_column(_TS)
    password_hash: Mapped[str] = mapped_column(Text)
    allow_comments: Mapped[bool] = mapped_column(Boolean, default=True)
    allow_download: Mapped[bool] = mapped_column(Boolean, default=False)
    invited: Mapped[list[str]] = mapped_column(JSON, default=list)
    warned_at: Mapped[datetime | None] = mapped_column(_TS)
    expired_at: Mapped[datetime | None] = mapped_column(_TS)


class ShareItem(AppBase):
    __tablename__ = "share_items"

    id: Mapped[uuid.UUID] = _pk()
    link_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("share_links.id", ondelete="CASCADE"), index=True
    )
    file_id: Mapped[uuid.UUID] = mapped_column(Uuid)
    position: Mapped[int] = mapped_column(Integer, default=0)
    title: Mapped[str] = mapped_column(String(256), default="")
    comment: Mapped[str] = mapped_column(Text, default="")
    related: Mapped[list[str]] = mapped_column(JSON, default=list)


class ShareGuest(AppBase):
    __tablename__ = "share_guests"

    id: Mapped[uuid.UUID] = _pk()
    link_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("share_links.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(128))
    email: Mapped[str] = mapped_column(String(256))
    session_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    created_at: Mapped[datetime] = mapped_column(_TS, default=utc_now)


class ShareComment(AppBase):
    __tablename__ = "share_comments"

    id: Mapped[uuid.UUID] = _pk()
    item_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("share_items.id", ondelete="CASCADE"), index=True
    )
    guest_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("share_guests.id", ondelete="SET NULL")
    )
    account_id: Mapped[uuid.UUID | None] = mapped_column(Uuid)
    author: Mapped[str] = mapped_column(String(128))
    body: Mapped[str] = mapped_column(Text)
    time_sec: Mapped[float | None] = mapped_column(Float)
    page: Mapped[int | None] = mapped_column(Integer)
    # Strokes drawn on the item, in the viewer's 2D annotation format (media pixels).
    drawing: Mapped[list[dict[str, Any]] | None] = mapped_column(JSON)
    imported_at: Mapped[datetime | None] = mapped_column(_TS)
    created_at: Mapped[datetime] = mapped_column(_TS, default=utc_now)


class Notification(AppBase):
    __tablename__ = "notifications"
    __table_args__ = (Index("ix_notifications_inbox", "account_id", "read_at", "created_at"),)

    id: Mapped[uuid.UUID] = _pk()
    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("accounts.id", ondelete="CASCADE")
    )
    project_uuid: Mapped[str] = mapped_column(
        String(36), ForeignKey("known_projects.uuid", ondelete="CASCADE"), index=True
    )
    type: Mapped[str] = mapped_column(String(32))
    title: Mapped[str] = mapped_column(String(256))
    body: Mapped[str] = mapped_column(Text, default="")
    link: Mapped[str] = mapped_column(Text, default="")
    entity_id: Mapped[str | None] = mapped_column(String(36))
    task_id: Mapped[str | None] = mapped_column(String(36))
    actor: Mapped[str] = mapped_column(String(128), default="")
    created_at: Mapped[datetime] = mapped_column(_TS, default=utc_now)
    read_at: Mapped[datetime | None] = mapped_column(_TS)


class NotificationPref(AppBase):
    """Per event type (`type:<name>`) or per project (`project:<uuid>`) switch."""

    __tablename__ = "notification_prefs"

    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True
    )
    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)


class Watcher(AppBase):
    """The Notify toggle: explicit opt-in or opt-out of one task or entity."""

    __tablename__ = "watchers"

    project_uuid: Mapped[str] = mapped_column(
        String(36), ForeignKey("known_projects.uuid", ondelete="CASCADE"), primary_key=True
    )
    target_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=True)


class AlertState(AppBase):
    """Last alert colour announced for a financing date, so each change is sent once."""

    __tablename__ = "alert_states"

    date_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("cost_dates.id", ondelete="CASCADE"), primary_key=True
    )
    state: Mapped[str] = mapped_column(String(8))


__all__ = [
    "AlertState",
    "Notification",
    "NotificationPref",
    "ShareComment",
    "ShareGuest",
    "ShareItem",
    "ShareLink",
    "Watcher",
]
