"""Pastel colours a Gantt bar can take (project base colour and per-task colour).

Only the names are stored; the frontend maps each one to a `--pastel-<name>` token.
"""

from __future__ import annotations

from typing import Literal

PastelName = Literal[
    "white", "rose", "peach", "butter", "mint", "sage", "sky", "periwinkle", "lavender", "sand"
]
PASTELS: tuple[str, ...] = (
    "white",
    "rose",
    "peach",
    "butter",
    "mint",
    "sage",
    "sky",
    "periwinkle",
    "lavender",
    "sand",
)
DEFAULT_PASTEL = "white"
