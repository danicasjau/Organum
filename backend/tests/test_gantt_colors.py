"""Gantt colours: a project base colour and an optional colour per task, pastels only."""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.test_phase7b_tasks_links import USER_PW, _authed, _setup_phase7b_project


@pytest.mark.asyncio
async def test_project_and_task_colours_are_pastels_set_by_task_editors(tmp_path: Path) -> None:
    app, p, _root, admin, meta = await _setup_phase7b_project(tmp_path)
    base = f"/api/v1/projects/{p}"
    art = await _authed(app, p, "art", USER_PW)
    prod = await _authed(app, p, "prod", USER_PW)

    # White by default; only pastel names are accepted.
    assert (await admin.get(f"{base}/project/settings")).json()["gantt_color"] == "white"
    assert (
        await admin.patch(f"{base}/project/settings", json={"gantt_color": "#ff0000"})
    ).status_code == 422
    # Whoever may create or modify tasks sets it (a producer, not an artist).
    assert (
        await art.patch(f"{base}/project/settings", json={"gantt_color": "mint"})
    ).status_code == 403
    r = await prod.patch(f"{base}/project/settings", json={"gantt_color": "mint"})
    assert r.status_code == 200, r.text
    assert r.json()["gantt_color"] == "mint"

    ent = await admin.post(
        f"{base}/entities",
        json={"name": "colour_ent", "department_ids": [meta["depts"]["Modeling"]]},
    )
    assert ent.status_code == 201, ent.text
    task = next(t for t in (await admin.get(f"{base}/tasks")).json()["items"] if t["color"] is None)
    url = f"{base}/tasks/{task['id']}"
    assert (await prod.patch(url, json={"color": "neon"})).status_code == 422
    assert (await art.patch(url, json={"color": "sky"})).status_code == 403
    r = await prod.patch(url, json={"color": "sky"}, headers={"X-Notify": "none"})
    assert r.status_code == 200, r.text
    listed = {t["id"]: t for t in (await admin.get(f"{base}/tasks")).json()["items"]}
    assert listed[task["id"]]["color"] == "sky"
    # Back to the project colour.
    r = await prod.patch(url, json={"color": None}, headers={"X-Notify": "none"})
    assert r.status_code == 200, r.text
    listed = {t["id"]: t for t in (await admin.get(f"{base}/tasks")).json()["items"]}
    assert listed[task["id"]]["color"] is None
