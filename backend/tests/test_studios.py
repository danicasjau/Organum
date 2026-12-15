"""Studios are global: created only in the Studios menu, linked to projects from inside them."""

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
async def test_studios_are_global_and_linked_per_project(
    test_app: tuple[object, AsyncClient, str, Path],
) -> None:
    _, admin, proj, _ = test_app
    base = f"/api/v1/projects/{proj}"
    # A project cannot create a studio; only link an existing one.
    made_here = await admin.post(f"{base}/studios", json={"name": "Nope"})
    assert made_here.status_code == 405
    missing = await admin.put(f"{base}/studios/00000000-0000-0000-0000-000000000001")
    assert missing.status_code == 404
    assert "Studios menu" in missing.json()["error"]["message"]

    made = await admin.post(
        "/api/v1/directory/studios", json={"name": "Logo Studio", "kind": "external"}
    )
    assert made.status_code == 201, made.text
    sid = made.json()["id"]
    assert (await admin.get(f"{base}/studios")).json() == []

    linked = await admin.put(f"{base}/studios/{sid}")
    assert linked.status_code == 200, linked.text
    row = linked.json()[0]
    assert (row["id"], row["name"], row["kind"], row["has_logo"]) == (
        sid,
        "Logo Studio",
        "external",
        False,
    )

    # The logo, name and kind are the global studio's.
    up = await admin.post(
        f"/api/v1/directory/studios/{sid}/logo",
        files={"file": ("logo.png", _png(), "image/png")},
    )
    assert up.status_code == 204, up.text
    r = await admin.patch(
        f"/api/v1/directory/studios/{sid}",
        json={"name": "Renamed Studio", "kind": "client", "color": "--series-3"},
    )
    assert r.status_code == 200, r.text
    row = (await admin.get(f"{base}/studios")).json()[0]
    assert (row["name"], row["kind"], row["color"], row["has_logo"]) == (
        "Renamed Studio",
        "client",
        "--series-3",
        True,
    )
    got = await admin.get(f"/api/v1/directory/studios/{sid}/logo")
    assert got.status_code == 200 and got.headers["content-type"] == "image/png"

    # Saving cost shares that leave the studio out keeps it linked, at 0%.
    other = (await admin.post("/api/v1/directory/studios", json={"name": "Other"})).json()["id"]
    shares = f"/api/v1/directory/projects/{proj}/studios"
    r = await admin.put(shares, json=[{"studio_id": other, "share_pct": 40}])
    assert r.status_code == 200, r.text
    got_shares = {x["studio_id"]: x["share_pct"] for x in r.json()}
    assert got_shares == {sid: 0.0, other: 40.0}
    assert {x["id"] for x in (await admin.get(f"{base}/studios")).json()} == {sid, other}
    assert (await admin.delete(f"{base}/studios/{other}")).status_code == 204

    # A linked studio cannot be deleted globally; unlinking first lets it go.
    assert (await admin.delete(f"/api/v1/directory/studios/{sid}")).status_code == 409
    assert (await admin.delete(f"{base}/studios/{sid}")).status_code == 204
    assert (await admin.get(f"{base}/studios")).json() == []
    assert (await admin.delete(f"/api/v1/directory/studios/{sid}")).status_code == 204
