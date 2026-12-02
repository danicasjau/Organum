"""What a new project starts with, read from `app/data/project_defaults.json`.

`ORGANUM_PROJECT_DEFAULTS` may point to another file with the same shape.
"""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path

from pydantic import BaseModel, ConfigDict, Field

DEFAULTS_FILE = Path(__file__).resolve().parent.parent / "data" / "project_defaults.json"


class ProjectDefaults(BaseModel):
    model_config = ConfigDict(extra="ignore")

    starter_departments: list[str] = Field(default_factory=list)
    department_default_tasks: list[str] = Field(default_factory=list)
    department_colors: list[str] = Field(default_factory=lambda: ["--series-1"], min_length=1)


@lru_cache(maxsize=1)
def project_defaults() -> ProjectDefaults:
    path = Path(os.environ.get("ORGANUM_PROJECT_DEFAULTS") or DEFAULTS_FILE)
    return ProjectDefaults.model_validate_json(path.read_text(encoding="utf-8"))
