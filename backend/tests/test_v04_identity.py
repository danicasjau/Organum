"""Global accounts, project isolation and hidden folders/entities, through the real API."""

from __future__ import annotations

import uuid
from pathlib import Path
from typing import Any

import pytest
from alembic.config import Config
from httpx import ASGITransport, AsyncClient
from PIL import Image
from sqlalchemy import create_engine, inspect, text

from alembic import command
from app.core.settings import Settings
from app.db.app_migrations import app_db_config
from app.main import create_app
from app.models.identity import Account, PermissionGrant, ProjectMember
from app.models.project_db import Entity
from app.models.visibility import FolderSetting
from app.services.auth_service import hash_password, reset_lockouts
from app.services.resolver import ROLE_POWER
from tests.conftest import attach_csrf_hook, make_entity_product_dir

PW = "Str0ngPass!2026"


async def add_account(
    app: Any, username: str, role: str, *projects: str, override: str | None = None
) -> uuid.UUID:
    async with app.state.app_session_factory() as db:
        acc = Account(
            username=username,
            display_name=username.title(),
            password_hash=hash_password(PW),
            role=role,
            power=ROLE_POWER[role],
        )
        db.add(acc)
        await db.flush()
        for p in projects:
            db.add(
                ProjectMember(
                    project_uuid=p, account_id=acc.id, role_override=override, extra_permissions={}
                )
            )
        await db.commit()
        return acc.id


async def client_for(app: Any, username: str, password: str = PW) -> AsyncClient:
    c = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    attach_csrf_hook(c)
    r = await c.post("/api/v1/auth/login", json={"username": username, "password": password})
    assert r.status_code == 200, r.text
    return c


async def test_login_needs_no_project_and_members_only_see_theirs(
    test_app: tuple[Any, AsyncClient, str, Path], tmp_path: Path
) -> None:
    app, admin, p1, _ = test_app
    p2 = (
        await admin.post("/api/v1/projects", json={"path": str(tmp_path / "p2"), "name": "Second"})
    ).json()["uuid"]
    await add_account(app, "maya", "producer", p1)
    await add_account(app, "boss", "executive_producer")
    maya, boss = await client_for(app, "maya"), await client_for(app, "boss")

    assert [p["uuid"] for p in (await maya.get("/api/v1/projects")).json()] == [p1]
    assert {p["uuid"] for p in (await boss.get("/api/v1/projects")).json()} == {p1, p2}
    # Every project endpoint is closed, and indistinguishable from a project that does not exist.
    for path in ("entities", "tasks", "users", "departments", "project/settings", "auth/me"):
        assert (await maya.get(f"/api/v1/projects/{p2}/{path}")).status_code == 404, path
        assert (await boss.get(f"/api/v1/projects/{p2}/{path}")).status_code == 200, path
    r = await maya.put("/api/v1/auth/active-project", json={"project_uuid": p2})
    assert r.status_code == 404
    me = (await maya.get("/api/v1/auth/me")).json()
    assert [p["project_uuid"] for p in me["user"]["projects_working_on"]] == [p1]
    # One session works across projects for those who have them.
    r = await boss.put("/api/v1/auth/active-project", json={"project_uuid": p2})
    assert r.json()["project_uuid"] == p2
    assert (await boss.get("/api/v1/auth/bootstrap")).json()["projects"] == []


async def test_power_rules_and_role_overrides(
    test_app: tuple[Any, AsyncClient, str, Path],
) -> None:
    app, _, p1, _ = test_app
    for name, role in (("prod", "producer"), ("prod2", "producer"), ("art", "artist")):
        await add_account(app, name, role, p1)
    prod = await client_for(app, "prod")
    base = f"/api/v1/projects/{p1}"
    for name in ("prod2", "art"):
        await client_for(app, name)  # creates the local projection
    users = {u["username"]: u for u in (await prod.get(f"{base}/users")).json()}
    roles = {r["name"]: r["id"] for r in (await prod.get(f"{base}/roles")).json()}

    async def patch(who: str, **body: Any) -> int:
        return (await prod.patch(f"{base}/users/{users[who]['id']}", json=body)).status_code

    assert await patch("prod2", full_name="X") == 403  # equal power
    assert await patch("admin", full_name="X") == 403  # higher power
    assert await patch("art", full_name="Art Two") == 200
    assert await patch("art", role_id=roles["executive_producer"]) == 403
    assert await patch("art", role_id=roles["producer"]) == 403  # override cannot raise
    assert await patch("prod", role_id=roles["artist"]) == 403  # not oneself
    # A temporary password always has to be changed.
    r = await prod.post(
        f"{base}/users/{users['art']['id']}/reset-password",
        json={"new_password": "TempPassw0rd!", "must_change_password": False},
    )
    assert r.status_code == 200
    art = await client_for(app, "art", "TempPassw0rd!")
    assert (await art.get(f"{base}/entities")).status_code == 403


async def test_role_override_cannot_exceed_project(
    test_app: tuple[Any, AsyncClient, str, Path],
) -> None:
    app, _, p1, _ = test_app
    await add_account(app, "narrow", "producer", p1, override="artist")
    narrow = await client_for(app, "narrow")
    me = (await narrow.get("/api/v1/auth/me")).json()
    assert me["user"]["role_name"] == "artist"
    assert "cost.view" not in me["capabilities"]


async def test_hidden_folder_and_entity_hold_on_every_path(
    test_app: tuple[Any, AsyncClient, str, Path],
) -> None:
    app, admin, p1, prod_root = test_app
    base = f"/api/v1/projects/{p1}"
    for name in ("open", "secret/vault"):
        d = make_entity_product_dir(prod_root, name)
        Image.new("RGB", (8, 8)).save(d / f"{name.replace('/', '_')}.png")
    await admin.post(f"{base}/reconcile")
    tree = (await admin.get(f"{base}/entities")).json()
    ents = {e["name"]: e for e in tree["entities"]}
    vault = ents["vault"]
    task = vault["departments"][0]["tasks"][0]
    file_id = task["product"]["versions"][0]["files"][0]["id"]
    assert (
        await admin.post(f"{base}/tasks/{task['id']}/comments", json={"body": "top secret"})
    ).status_code == 201

    pid = await add_account(app, "prod", "producer", p1)
    prod = await client_for(app, "prod")
    assert len((await prod.get(f"{base}/entities")).json()["entities"]) == 2

    ctx = await app.state.project_registry.get_project(p1, None)
    async with ctx.session_factory() as db:
        db.add(FolderSetting(rel_path="secret", visibility="restricted"))
        await db.commit()

    async def visible() -> set[str]:
        out = (await prod.get(f"{base}/entities")).json()
        assert not any(f.startswith("secret") for f in out["plain_folders"])
        return {e["name"] for e in out["entities"]}

    assert await visible() == {"open"}
    assert (await prod.get(f"{base}/entities?q=vault")).json()["entities"] == []
    for path in (
        f"files/{file_id}/content",
        f"files/{file_id}/inspect",
        f"files/{file_id}/thumbnail",
        f"files/{file_id}/annotations",
        f"entities/{vault['id']}/data",
        f"entities/{vault['id']}/links",
        f"entities/{vault['id']}/thumbnail",
        f"tasks/{task['id']}",
        f"tasks/{task['id']}/product",
        f"tasks/{task['id']}/scenefiles",
        f"tasks/{task['id']}/comments",
        f"tasks/{task['id']}/download",
    ):
        assert (await prod.get(f"{base}/{path}")).status_code == 404, path
    r = await prod.patch(f"{base}/entities/{vault['id']}", json={"name": "x"})
    assert r.status_code == 404
    listing = (await prod.get(f"{base}/tasks")).text
    assert task["id"] not in listing
    # Reconcile by a blinded user must not recreate or lose what they cannot see.
    assert (await prod.post(f"{base}/reconcile")).status_code == 200
    assert len((await admin.get(f"{base}/entities")).json()["entities"]) == 2

    # Comment level: may comment, may not edit.
    async with app.state.app_session_factory() as db:
        db.add(
            PermissionGrant(
                project_uuid=p1,
                subject_type="user",
                subject_id=str(pid),
                resource_type="folder",
                resource_id="secret",
                effect="allow",
                level="comment",
            )
        )
        await db.commit()
    assert {e["name"] for e in (await prod.get(f"{base}/entities")).json()["entities"]} == {
        "open",
        "vault",
    }
    r = await prod.patch(f"{base}/entities/{vault['id']}", json={"name": "x"})
    assert r.status_code == 403
    r = await prod.post(f"{base}/tasks/{task['id']}/comments", json={"body": "ok"})
    assert r.status_code == 201


async def test_cost_sensitive_documents_need_cost_access(
    test_app: tuple[Any, AsyncClient, str, Path],
) -> None:
    app, admin, p1, prod_root = test_app
    make_entity_product_dir(prod_root, "dossier")
    base = f"/api/v1/projects/{p1}"
    await admin.post(f"{base}/reconcile")
    ctx = await app.state.project_registry.get_project(p1, None)
    async with ctx.session_factory() as db:
        ent = (await db.execute(Entity.__table__.select())).first()
        assert ent is not None
        await db.execute(Entity.__table__.update().values(cost_sensitive=True))
        await db.commit()
    await add_account(app, "sup", "supervisor", p1)
    await add_account(app, "prod", "producer", p1)
    sup, prod = await client_for(app, "sup"), await client_for(app, "prod")
    assert (await sup.get(f"{base}/entities")).json()["entities"] == []
    assert len((await prod.get(f"{base}/entities")).json()["entities"]) == 1


async def test_lockout_follows_the_account_across_addresses(
    test_app: tuple[Any, AsyncClient, str, Path],
) -> None:
    app, _, p1, _ = test_app
    await add_account(app, "victim", "artist", p1)
    for i in range(25):
        t = ASGITransport(app=app, client=(f"10.0.0.{i + 1}", 1))
        async with AsyncClient(transport=t, base_url="http://test") as c:
            await c.post("/api/v1/auth/login", json={"username": "victim", "password": "wrong"})
    t = ASGITransport(app=app, client=("10.9.9.9", 1))
    async with AsyncClient(transport=t, base_url="http://test") as c:
        r = await c.post("/api/v1/auth/login", json={"username": "victim", "password": PW})
    assert r.status_code == 401
    reset_lockouts()


async def test_project_creation_requires_first_run_account_setup(tmp_path: Path) -> None:
    cfg = Settings(
        app_db_url=f"sqlite+aiosqlite:///{(tmp_path / 'app.db').as_posix()}",
        demo_project_path=tmp_path / "none",
        initial_admin_password="",
    )
    app = create_app(cfg)
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c,
    ):
        r = await c.post("/api/v1/projects", json={"path": str(tmp_path / "p"), "name": "P"})
        assert r.status_code == 403
        assert "initial administrator" in r.text


def test_app_db_migrations_are_reversible_and_keep_existing_rows(tmp_path: Path) -> None:
    url = f"sqlite:///{(tmp_path / 'app.db').as_posix()}"
    cfg: Config = app_db_config(url)
    command.upgrade(cfg, "a0001_baseline")
    engine = create_engine(url)
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO known_projects(uuid,name,path,last_opened) VALUES('u','P','/p','2026')"
            )
        )
    command.upgrade(cfg, "head")
    assert "accounts" in inspect(engine).get_table_names()
    command.downgrade(cfg, "base")
    names = set(inspect(engine).get_table_names())
    assert "accounts" not in names
    with engine.begin() as c:
        assert c.execute(text("SELECT name FROM known_projects")).scalar() == "P"
    engine.dispose()


@pytest.mark.parametrize("col", ["visibility", "cost_sensitive"])
def test_project_migration_0011_keeps_entities_and_children(tmp_path: Path, col: str) -> None:
    url = f"sqlite+aiosqlite:///{(tmp_path / 'p.db').as_posix()}"
    cfg = Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    cfg.set_main_option("sqlalchemy.url", url)
    command.upgrade(cfg, "0010_company_logo")
    engine = create_engine(url.replace("+aiosqlite", ""))
    with engine.begin() as c:
        c.execute(
            text(
                "INSERT INTO entities(id,name,folder_name,rel_path,thumbnail_source,is_missing,"
                "created_at,updated_at) VALUES('e1','A','A','A','auto',0,'2026','2026')"
            )
        )
        c.execute(
            text(
                "INSERT INTO entity_data(id,entity_id,key,value_type,value_text,created_at,"
                "updated_at) VALUES('d1','e1','k','str','v','2026','2026')"
            )
        )
    command.upgrade(cfg, "0011_visibility")
    assert col in {c["name"] for c in inspect(engine).get_columns("entities")}
    command.downgrade(cfg, "0010_company_logo")
    with engine.begin() as c:
        assert c.execute(text("SELECT count(*) FROM entity_data")).scalar() == 1
    engine.dispose()


async def test_default_departments_are_copied_into_new_projects(
    test_app: tuple[Any, AsyncClient, str, Path], tmp_path: Path
) -> None:
    app, admin, p1, _ = test_app
    url = "/api/v1/directory/defaults/departments"
    assert (await admin.put(url, json=["Story", " Layout ", "Story"])).json() == ["Story", "Layout"]
    await add_account(app, "prod", "producer", p1)
    prod = await client_for(app, "prod")
    assert (await prod.put(url, json=[])).status_code == 403

    async def departments(name: str, **extra: Any) -> list[str]:
        body = {"path": str(tmp_path / name), "name": name, **extra}
        uid = (await admin.post("/api/v1/projects", json=body)).json()["uuid"]
        rows = (await admin.get(f"/api/v1/projects/{uid}/departments")).json()
        return [d["name"] for d in rows]

    assert await departments("with_defaults") == ["Story", "Layout"]
    assert await departments("explicit", starter_departments=[]) == []
