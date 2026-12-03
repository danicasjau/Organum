"""Minimum levels for entities and tasks, per-person allow / deny, and entity options."""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.test_phase7b_tasks_links import USER_PW, _authed, _setup_phase7b_project


@pytest.mark.asyncio
async def test_entity_and_task_rules_follow_minimum_level(tmp_path: Path) -> None:
    app, p, _root, admin, _meta = await _setup_phase7b_project(tmp_path)
    lead = await _authed(app, p, "lead", USER_PW)
    art = await _authed(app, p, "art", USER_PW)
    base = f"/api/v1/projects/{p}"

    async def create(client: object, name: str) -> int:
        r = await client.post(f"{base}/entities", json={"name": name})  # type: ignore[attr-defined]
        return int(r.status_code)

    # Lead (power 50) reaches the default minimum; Artist (40) does not.
    assert await create(lead, "lead_made") == 201
    assert await create(art, "artist_made") == 403
    me = (await art.get(f"{base}/auth/me")).json()
    assert me["permissions"]["entity.create"] == "none"
    for cap in me["capacity_permissions"].values():
        assert "task.edit_fields" not in cap

    # Raising the minimum to Supervisor stops the lead too.
    r = await admin.put(f"{base}/options/floors", json={"floors": {"entity.create": 60}})
    assert r.status_code == 200
    assert r.json()["floors"] == {"entity.create": 60, "entity.modify": 50, "task.modify": 50}
    assert await create(lead, "lead_again") == 403
    assert (await lead.put(f"{base}/options/floors", json={"floors": {}})).status_code == 403

    # One person can be allowed or denied, whatever the role and power.
    accounts = (await admin.get("/api/v1/directory/accounts")).json()
    ids = {a["username"]: a["id"] for a in accounts}
    member = f"/api/v1/directory/projects/{p}/members"
    r = await admin.put(
        f"{member}/{ids['art']}",
        json={"role_override": None, "extra_permissions": {"entity.create": "allow"}},
    )
    assert r.status_code == 204, r.text
    assert await create(art, "artist_allowed") == 201
    r = await admin.put(
        f"{member}/{ids['art']}",
        json={"role_override": None, "extra_permissions": {"comment": "allow"}},
    )
    assert r.status_code == 400

    tree = (await admin.get(f"{base}/entities")).json()
    eid = next(e["id"] for e in tree["entities"] if e["name"] == "lead_made")
    assert (
        await lead.patch(f"{base}/entities/{eid}", json={"description": "ok"})
    ).status_code == 200
    await admin.put(
        f"{member}/{ids['lead']}",
        json={"role_override": None, "extra_permissions": {"entity.modify": "deny"}},
    )
    assert (
        await lead.patch(f"{base}/entities/{eid}", json={"description": "no"})
    ).status_code == 403


@pytest.mark.asyncio
async def test_entity_types_and_department_presets(tmp_path: Path) -> None:
    app, p, _root, admin, meta = await _setup_phase7b_project(tmp_path)
    art = await _authed(app, p, "art", USER_PW)
    url = f"/api/v1/projects/{p}/options/entities"
    body = {
        "types": [" Character ", "Prop", "character", ""],
        "presets": {"Character": [meta["depts"]["Modeling"], meta["depts"]["Modeling"]]},
    }
    r = await admin.put(url, json=body)
    assert r.status_code == 200
    assert r.json() == {
        "types": ["Character", "Prop"],
        "presets": {"Character": [meta["depts"]["Modeling"]], "Prop": []},
    }
    assert (await art.get(url)).json()["types"] == ["Character", "Prop"]
    assert (await art.put(url, json=body)).status_code == 403
