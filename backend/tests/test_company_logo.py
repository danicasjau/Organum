"""Company logo/avatar upload, fetch and removal."""

from __future__ import annotations

import io
from pathlib import Path

import pytest
from httpx import AsyncClient
from PIL import Image


def _png(color: tuple[int, int, int] = (200, 40, 40), size: int = 600) -> bytes:
    buf = io.BytesIO()
    Image.new("RGB", (size, size), color).save(buf, format="PNG")
    return buf.getvalue()


@pytest.mark.asyncio
async def test_company_logo_roundtrip(test_app: tuple[object, AsyncClient, str, Path]) -> None:
    _, admin, proj, _ = test_app
    base = f"/api/v1/projects/{proj}"
    co = await admin.post(
        f"{base}/companies", json={"name": "Logo Studio", "short_code": "LGO", "kind": "external"}
    )
    assert co.status_code == 201, co.text
    cid = co.json()["id"]
    assert co.json()["logo_file"] is None

    missing = await admin.get(f"{base}/companies/{cid}/logo")
    assert missing.status_code == 404

    up = await admin.post(
        f"{base}/companies/{cid}/logo", files={"file": ("logo.png", _png(), "image/png")}
    )
    assert up.status_code == 200, up.text
    assert up.json()["logo_file"] == f"{cid}.png"

    got = await admin.get(f"{base}/companies/{cid}/logo")
    assert got.status_code == 200
    assert got.headers["content-type"] == "image/png"
    with Image.open(io.BytesIO(got.content)) as im:
        assert max(im.size) <= 256  # thumbnailed

    listed = {c["id"]: c for c in (await admin.get(f"{base}/companies")).json()}
    assert listed[cid]["logo_file"] == f"{cid}.png"

    bad = await admin.post(
        f"{base}/companies/{cid}/logo", files={"file": ("x.png", b"not an image", "image/png")}
    )
    assert bad.status_code == 400

    rm = await admin.delete(f"{base}/companies/{cid}/logo")
    assert rm.status_code == 200 and rm.json()["logo_file"] is None
    assert (await admin.get(f"{base}/companies/{cid}/logo")).status_code == 404
