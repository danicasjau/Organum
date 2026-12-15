"""Roles plus per-person overrides (Default / Allow / Deny), last-Admin protection, and entity
options. There are no numeric levels: what a role may do is its permission matrix."""

from __future__ import annotations

from pathlib import Path

import pytest

from tests.test_phase7b_tasks_links import USER_PW, _authed, _setup_phase7b_project


@pytest.mark.asyncio
async def test_person_overrides_beat_the_role(tmp_path: Path) -> None:
    app, p, _root, admin, _meta = await _setup_phase7b_project(tmp_path)
    lead = await _authed(app, p, "lead", USER_PW)
    art = await _authed(app, p, "art", USER_PW)
    base = f"/api/v1/projects/{p}"

    async def create(client: object, name: str) -> int:
        r = await client.post(f"{base}/entities", json={"name": name})  # type: ignore[attr-defined]
        return int(r.status_code)

    # The role decides by default: Lead creates entities, Artist does not.
    assert await create(lead, "lead_made") == 201
    assert await create(art, "artist_made") == 403
    assert (await admin.get(f"{base}/options/floors")).status_code == 404  # no levels any more

    accounts = (await admin.get("/api/v1/directory/accounts")).json()
    ids = {a["username"]: a["id"] for a in accounts}
    assert all("power" not in a for a in accounts)
    member = f"/api/v1/directory/projects/{p}/members"

    async def override(who: str, rules: dict[str, str]) -> int:
        r = await admin.put(
            f"{member}/{ids[who]}", json={"role_override": None, "extra_permissions": rules}
        )
        return int(r.status_code)

    # Allow gives what the role does not; any permission or capability can be overridden.
    assert await override("art", {"entity.create": "allow", "comment": "allow"}) == 204
    assert await create(art, "artist_allowed") == 201
    me = (await art.get(f"{base}/auth/me")).json()
    assert me["permissions"]["entity.create"] == "all"
    assert await override("art", {"made.up": "allow"}) == 400
    # Back to Default (absent) follows the role again.
    assert await override("art", {}) == 204
    assert await create(art, "artist_again") == 403

    # Deny takes away what the role gives.
    tree = (await admin.get(f"{base}/entities")).json()
    eid = next(e["id"] for e in tree["entities"] if e["name"] == "lead_made")
    assert (
        await lead.patch(f"{base}/entities/{eid}", json={"description": "ok"})
    ).status_code == 200
    assert await override("lead", {"entity.modify": "deny", "task.edit_fields": "deny"}) == 204
    assert (
        await lead.patch(f"{base}/entities/{eid}", json={"description": "no"})
    ).status_code == 403
    me = (await lead.get(f"{base}/auth/me")).json()
    assert all("task.edit_fields" not in c for c in me["capacity_permissions"].values())

    # Admins change their own permissions, and a deny binds them too.
    assert await override("admin", {"entity.create": "deny"}) == 204
    assert await create(admin, "admin_made") == 403
    assert await override("admin", {}) == 204
    assert await create(admin, "admin_made") == 201


@pytest.mark.asyncio
async def test_the_last_admin_keeps_admin_rights(tmp_path: Path) -> None:
    _app, p, _root, admin, _meta = await _setup_phase7b_project(tmp_path)
    accounts = (await admin.get("/api/v1/directory/accounts")).json()
    me = next(a["id"] for a in accounts if a["username"] == "admin")
    lead = next(a["id"] for a in accounts if a["username"] == "lead")
    acc = f"/api/v1/directory/accounts/{me}"
    member = f"/api/v1/directory/projects/{p}/members/{me}"

    async def refuse(key: str) -> int:
        r = await admin.put(
            member, json={"role_override": None, "extra_permissions": {key: "deny"}}
        )
        return int(r.status_code)

    for r in (
        await admin.patch(acc, json={"role": "producer"}),
        await admin.patch(acc, json={"active": False}),
    ):
        assert r.status_code == 400 and r.json()["error"]["code"] == "last_admin"
    assert await refuse("role.manage") == 400
    assert await refuse("user.manage") == 400
    assert await refuse("task.delete") == 204  # anything else is the Admin's own choice
    assert (await admin.delete(acc)).status_code == 400  # never one's own account
    # Admin is a built-in role: it can be neither renamed nor deleted.
    assert (await admin.delete("/api/v1/directory/roles/admin")).status_code == 404

    # With a second Admin, the first may step down; the second is then the last one.
    r = await admin.patch(f"/api/v1/directory/accounts/{lead}", json={"role": "admin"})
    assert r.status_code == 200, r.text
    r = await admin.patch(acc, json={"role": "producer"})
    assert r.status_code == 200, r.text
    assert r.json()["role"] == "producer"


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
