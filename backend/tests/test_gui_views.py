"""Poster covers, studio logos and the cost fixture of the end-to-end tests."""

from __future__ import annotations

import io
from pathlib import Path
from typing import Any

from httpx import AsyncClient
from PIL import Image

from tests.fixtures import e2e_costs as demo
from tests.test_v04_identity import add_account, client_for


def png(w: int, h: int) -> bytes:
    out = io.BytesIO()
    Image.new("RGB", (w, h), (200, 30, 30)).save(out, "PNG")
    return out.getvalue()


async def test_covers_are_cropped_to_a_movie_poster(
    test_app: tuple[Any, AsyncClient, str, Path],
) -> None:
    _, admin, p1, _ = test_app
    url = f"/api/v1/directory/projects/{p1}/cover"
    r = await admin.post(url, files={"file": ("wide.png", png(1600, 900), "image/png")})
    assert r.status_code == 204
    with Image.open(io.BytesIO((await admin.get(url)).content)) as im:
        assert im.width * 3 == im.height * 2


async def test_studio_logo_is_super_only_and_removed_with_the_studio(
    test_app: tuple[Any, AsyncClient, str, Path],
) -> None:
    app, admin, p1, _ = test_app
    sid = (await admin.post("/api/v1/directory/studios", json={"name": "S"})).json()["id"]
    url = f"/api/v1/directory/studios/{sid}/logo"
    await add_account(app, "prod", "producer", p1)
    prod = await client_for(app, "prod")
    files = {"file": ("l.png", png(300, 200), "image/png")}
    assert (await prod.post(url, files=files)).status_code == 403
    bad = {"file": ("l.png", b"<svg onload=x>", "image/png")}
    assert (await admin.post(url, files=bad)).status_code == 400
    assert (await admin.post(url, files=files)).status_code == 204
    assert (await admin.get(url)).headers["content-type"] == "image/png"
    # A studio outside the producer's projects does not exist for them.
    assert (await prod.get(url)).status_code == 404
    detail = (await admin.get("/api/v1/directory/studios")).json()[0]
    assert detail["has_logo"]
    folder = app.state.settings.studio_logos_dir
    assert len(list(folder.iterdir())) == 1
    assert (await admin.delete(f"/api/v1/directory/studios/{sid}")).status_code == 204
    assert list(folder.iterdir()) == []


async def test_fixture_costs_are_idempotent_and_never_touch_real_costs(
    test_app: tuple[Any, AsyncClient, str, Path],
) -> None:
    app, admin, p1, _ = test_app

    async def run(**kw: Any) -> str:
        async with app.state.app_session_factory() as db:
            return await demo.seed(db, year=2026, **kw)

    assert "nothing was changed" in await run()  # any other project is left alone
    await admin.patch(f"/api/v1/directory/projects/{p1}", json={"title": demo.PROJECT})
    assert "added" in await run()
    assert "added" in await run()
    over = (await admin.get("/api/v1/cost/super/overview")).json()
    assert [len(s["items"]) for s in over["scopes"]] == [len(demo.ITEMS)] * 2
    assert sum(s["share_pct"] for s in over["scopes"]) == 100
    scope = over["scopes"][0]
    base = f"/api/v1/cost/{p1}/{scope['studio_id']}"
    await admin.post(f"{base}/items", json={"name": "Real", "start": "2026-01-01", "amount": 5})
    assert "already has costs" in await run()
    assert "removed" in await run(remove=True)
    left = [
        i["name"]
        for s in (await admin.get("/api/v1/cost/super/overview")).json()["scopes"]
        for i in s["items"]
    ]
    assert left == ["Real"]
