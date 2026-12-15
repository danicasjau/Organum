"""Global identity, projects and permissions (data/app.db)."""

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
    String,
    Text,
    Uuid,
)
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import TimestampMixin, utc_now
from app.models.app_db import AppBase

_TS = DateTime(timezone=True)


class Studio(TimestampMixin, AppBase):
    """A studio: our own team, a vendor studio or a client. Created only in the global Studios
    menu; projects link to it (ProjectStudio)."""

    __tablename__ = "studios"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    name: Mapped[str] = mapped_column(String(128), unique=True)
    kind: Mapped[str] = mapped_column(String(16), default="internal")  # internal|external|client
    color: Mapped[str] = mapped_column(String(32), default="--series-1")
    logo_file: Mapped[str | None] = mapped_column(String(255))


class Account(TimestampMixin, AppBase):
    """One person across every project. `project.db` users rows are local projections."""

    __tablename__ = "accounts"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    username: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(Text)
    display_name: Mapped[str] = mapped_column(String(128))
    email: Mapped[str | None] = mapped_column(String(256))
    role: Mapped[str] = mapped_column(String(64), index=True)
    studio_id: Mapped[uuid.UUID | None] = mapped_column(
        Uuid, ForeignKey("studios.id", ondelete="SET NULL")
    )
    active: Mapped[bool] = mapped_column(Boolean, default=True)
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False)
    has_initial_password: Mapped[bool] = mapped_column(Boolean, default=False)
    cost_read_only: Mapped[bool] = mapped_column(Boolean, default=False)
    last_login: Mapped[datetime | None] = mapped_column(_TS)
    last_project_uuid: Mapped[str | None] = mapped_column(String(36))
    reset_token_hash: Mapped[str | None] = mapped_column(String(64), index=True)
    reset_expires_at: Mapped[datetime | None] = mapped_column(_TS)


class AccountSession(AppBase):
    __tablename__ = "account_sessions"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("accounts.id", ondelete="CASCADE"), index=True
    )
    token_hash: Mapped[str] = mapped_column(String(64), unique=True, index=True)
    csrf_token: Mapped[str] = mapped_column(String(64))
    project_uuid: Mapped[str | None] = mapped_column(String(36))
    ip: Mapped[str | None] = mapped_column(String(64))
    user_agent: Mapped[str | None] = mapped_column(String(256))
    remember: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(_TS, default=utc_now)
    last_seen_at: Mapped[datetime] = mapped_column(_TS, default=utc_now)
    expires_at: Mapped[datetime] = mapped_column(_TS)
    revoked_at: Mapped[datetime | None] = mapped_column(_TS)


class ProjectInfo(TimestampMixin, AppBase):
    """Presentation and settings for a known project (title and path stay in known_projects)."""

    __tablename__ = "project_info"

    project_uuid: Mapped[str] = mapped_column(
        String(36), ForeignKey("known_projects.uuid", ondelete="CASCADE"), primary_key=True
    )
    description: Mapped[str] = mapped_column(Text, default="")
    color: Mapped[str] = mapped_column(String(32), default="--series-1")
    cover_file: Mapped[str | None] = mapped_column(String(255))
    status: Mapped[str] = mapped_column(String(16), default="active")
    folder_paths: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    appearance: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    adopted: Mapped[bool] = mapped_column(Boolean, default=False)


class ProjectStudio(AppBase):
    __tablename__ = "project_studios"

    project_uuid: Mapped[str] = mapped_column(
        String(36), ForeignKey("known_projects.uuid", ondelete="CASCADE"), primary_key=True
    )
    studio_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("studios.id", ondelete="CASCADE"), primary_key=True
    )
    share_pct: Mapped[float] = mapped_column(Float, default=0.0)


class ProjectMember(AppBase):
    __tablename__ = "project_members"

    project_uuid: Mapped[str] = mapped_column(
        String(36), ForeignKey("known_projects.uuid", ondelete="CASCADE"), primary_key=True
    )
    account_id: Mapped[uuid.UUID] = mapped_column(
        Uuid, ForeignKey("accounts.id", ondelete="CASCADE"), primary_key=True, index=True
    )
    role_override: Mapped[str | None] = mapped_column(String(64))
    # Per-person overrides in this project: permission or capability key -> "allow" | "deny".
    # Absent means "follow the role". An override always beats the role.
    extra_permissions: Mapped[dict[str, str]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(_TS, default=utc_now)


class PermissionGrant(AppBase):
    __tablename__ = "permission_grants"
    __table_args__ = (Index("ix_grants_resource", "project_uuid", "resource_type", "resource_id"),)

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    project_uuid: Mapped[str] = mapped_column(
        String(36), ForeignKey("known_projects.uuid", ondelete="CASCADE")
    )
    subject_type: Mapped[str] = mapped_column(String(8))  # user | role
    subject_id: Mapped[str] = mapped_column(String(64))  # account id | role name
    resource_type: Mapped[str] = mapped_column(String(16))
    resource_id: Mapped[str] = mapped_column(Text)
    effect: Mapped[str] = mapped_column(String(8))  # allow | deny
    level: Mapped[str] = mapped_column(String(8), default="view")
    created_at: Mapped[datetime] = mapped_column(_TS, default=utc_now)


class CustomRole(AppBase):
    """A role an Admin created, usable everywhere next to the built-in ones.

    Each project keeps its own permission matrix for it (project.db `roles`), seeded empty.
    """

    __tablename__ = "custom_roles"

    name: Mapped[str] = mapped_column(String(64), primary_key=True)
    label: Mapped[str] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(_TS, default=utc_now)


class RoleCapability(AppBase):
    """Global capability matrix (Admin only); overrides the defaults in services.resolver."""

    __tablename__ = "role_capabilities"

    role: Mapped[str] = mapped_column(String(64), primary_key=True)
    capability: Mapped[str] = mapped_column(String(32), primary_key=True)
    allowed: Mapped[bool] = mapped_column(Boolean, default=False)


class AppSetting(AppBase):
    __tablename__ = "app_settings"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[Any] = mapped_column(JSON)


class AppAudit(AppBase):
    __tablename__ = "app_audit"

    id: Mapped[uuid.UUID] = mapped_column(Uuid, primary_key=True, default=uuid.uuid4)
    ts: Mapped[datetime] = mapped_column(_TS, default=utc_now, index=True)
    account_id: Mapped[uuid.UUID | None] = mapped_column(Uuid, index=True)
    project_uuid: Mapped[str | None] = mapped_column(String(36), index=True)
    action: Mapped[str] = mapped_column(String(64), index=True)
    resource_type: Mapped[str] = mapped_column(String(32), default="")
    resource_id: Mapped[str] = mapped_column(String(128), default="")
    diff: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
