from __future__ import annotations

from pathlib import Path

from alembic.config import Config

from alembic import command

_SCRIPTS = Path(__file__).resolve().parents[2] / "alembic_app"


def app_db_config(db_url: str) -> Config:
    cfg = Config()
    cfg.set_main_option("script_location", _SCRIPTS.as_posix())
    cfg.set_main_option("path_separator", "os")
    cfg.set_main_option("sqlalchemy.url", db_url.replace("%", "%%"))
    return cfg


def upgrade_app_db(db_url: str) -> None:
    """Run Alembic migrations up to head for data/app.db."""
    command.upgrade(app_db_config(db_url), "head")
