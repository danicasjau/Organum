from __future__ import annotations

from sqlalchemy import String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base, TimestampMixin


class FolderSetting(TimestampMixin, Base):
    """Presentation and visibility of a plain folder inside 01_Production."""

    __tablename__ = "folder_settings"

    rel_path: Mapped[str] = mapped_column(Text, primary_key=True)
    display_name: Mapped[str] = mapped_column(String(128), default="", nullable=False)
    color: Mapped[str] = mapped_column(String(32), default="", nullable=False)
    image_file: Mapped[str | None] = mapped_column(String(255), nullable=True)
    visibility: Mapped[str] = mapped_column(String(16), default="inherit", nullable=False)
