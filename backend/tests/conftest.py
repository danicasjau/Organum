from __future__ import annotations

import json
import os
import secrets
import uuid
from collections.abc import AsyncIterator
from pathlib import Path
from typing import Any

import httpx
import pytest
from httpx import ASGITransport, AsyncClient

from app.core.settings import Settings
from app.main import create_app
from app.services.auth_service import CSRF_COOKIE_NAME, reset_lockouts

os.environ["ORGANUM_PERIODIC_SECONDS"] = "0"


def strong_password() -> str:
    """A new random password for each test run: no password is written in the tests."""
    return f"Pw-{secrets.token_urlsafe(18)}"


# pytest loads this file as `conftest` and tests import it as `tests.conftest`: both copies
# must agree, so the run's password lives in the environment of the test process only.
TEST_ADMIN_PASSWORD = os.environ.setdefault("ORGANUM_TEST_ADMIN_PASSWORD", strong_password())


def attach_csrf_hook(client: AsyncClient) -> None:
    """Attach an httpx request hook that sends X-CSRF-Token from cookies on mutations."""

    async def _inject_csrf(request: httpx.Request) -> None:
        if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
            csrf_val = client.cookies.get(CSRF_COOKIE_NAME)
            if csrf_val and "x-csrf-token" not in {k.lower() for k in request.headers}:
                request.headers["X-CSRF-Token"] = csrf_val

    client.event_hooks["request"].append(_inject_csrf)


async def create_first_admin(client: AsyncClient) -> None:
    """First-run setup: the administrator exists before the first project, as on a fresh install."""
    resp = await client.post(
        "/api/v1/auth/setup",
        json={
            "username": "admin",
            "display_name": "Administrator",
            "password": TEST_ADMIN_PASSWORD,
        },
    )
    assert resp.status_code == 201, resp.text


async def login_client(
    client: AsyncClient,
    project_uuid: str,
    username: str,
    password: str,
) -> dict[str, Any]:
    resp = await client.post(
        f"/api/v1/projects/{project_uuid}/auth/login",
        json={"project_uuid": project_uuid, "username": username, "password": password},
    )
    assert resp.status_code == 200, resp.text
    return dict(resp.json())


async def authenticate_project_admin(client: AsyncClient, project_uuid: str) -> None:
    """Sign in to the project as the administrator created by first-run setup."""
    await login_client(client, project_uuid, "admin", TEST_ADMIN_PASSWORD)


def make_entity_product_dir(
    production_root: Path,
    entity_name: str = "hero",
    dept: str = "Modeling",
    task: str = "main",
    version: str = "v0001",
) -> Path:
    ent_dir = production_root / entity_name
    ent_dir.mkdir(parents=True, exist_ok=True)
    marker = ent_dir / ".entity.json"
    if not marker.exists():
        marker.write_text(
            json.dumps({"uuid": str(uuid.uuid4()), "schema_version": 2}, indent=2),
            encoding="utf-8",
        )
    ver_dir = ent_dir / dept / task / "products" / version
    ver_dir.mkdir(parents=True, exist_ok=True)
    master = ver_dir.parent / "master.json"
    if not master.exists():
        master.write_text(json.dumps({"version": version}, indent=2), encoding="utf-8")
    return ver_dir


async def post_studio(client: AsyncClient, url: str, json: dict[str, Any]) -> httpx.Response:
    """Create a global studio (Studios menu) and link it to the project of `url`
    (`/api/v1/projects/<uuid>/studios`).

    Returns a 201 response carrying the linked studio, like the old in-project create did.
    Studios cannot be created inside a project any more.
    """
    base = url.removesuffix("/studios")
    body = {"name": json["name"], "kind": json.get("kind", "internal")}
    if "color" in json:
        body["color"] = json["color"]
    made = await client.post("/api/v1/directory/studios", json=body)
    assert made.status_code == 201, made.text
    sid = made.json()["id"]
    linked = await client.put(f"{base}/studios/{sid}")
    assert linked.status_code == 200, linked.text
    if json.get("department_ids"):
        r = await client.put(
            f"{base}/studios/{sid}/departments", json={"department_ids": json["department_ids"]}
        )
        assert r.status_code == 200, r.text
    row = next(s for s in (await client.get(f"{base}/studios")).json() if s["id"] == sid)
    return httpx.Response(201, json=row)


async def reconcile_files_map(client: AsyncClient, project_uuid: str) -> dict[str, dict[str, Any]]:
    rec = await client.post(f"/api/v1/projects/{project_uuid}/reconcile")
    assert rec.status_code == 200
    tree = (await client.get(f"/api/v1/projects/{project_uuid}/entities")).json()
    by_name: dict[str, dict[str, Any]] = {}
    for ent in tree["entities"]:
        for dept in ent["departments"]:
            for task in dept["tasks"]:
                prod = task.get("product")
                if not prod:
                    continue
                for ver in prod["versions"]:
                    for f in ver["files"]:
                        by_name[str(f["filename"])] = f
    return by_name


@pytest.fixture
async def test_app(tmp_path: Path) -> AsyncIterator[tuple[object, AsyncClient, str, Path]]:
    reset_lockouts()
    app_db = tmp_path / "app.db"
    proj_root = tmp_path / "test_project"
    demo_proj = tmp_path / "absent_demo"

    settings = Settings(
        app_db_url=f"sqlite+aiosqlite:///{app_db.as_posix()}",
        demo_project_path=demo_proj,
        auto_scan_on_startup=False,
    )
    app = create_app(settings)

    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client,
    ):
        attach_csrf_hook(client)
        # 1. Set the first administrator password explicitly, then bootstrap a project.
        setup = await client.post(
            "/api/v1/auth/setup",
            json={
                "username": "admin",
                "display_name": "Administrator",
                "password": TEST_ADMIN_PASSWORD,
            },
        )
        assert setup.status_code == 201, setup.text
        resp = await client.post(
            "/api/v1/projects",
            json={"path": str(proj_root), "name": "Test Project"},
        )
        assert resp.status_code == 201
        project_uuid = str(resp.json()["uuid"])

        # 2. Authenticate as the administrator created during first-run setup.
        await login_client(client, project_uuid, "admin", TEST_ADMIN_PASSWORD)
        yield app, client, project_uuid, proj_root / "01_Production"
