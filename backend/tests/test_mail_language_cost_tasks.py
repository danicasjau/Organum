"""Task requirements on financing dates, entity-only links, deleting people, email and language."""

from __future__ import annotations

import uuid
from typing import Any

from app.models.identity import Account
from app.services import mail_templates
from tests.conftest import make_entity_product_dir, strong_password
from tests.test_v04_cost_api import cost  # noqa: F401  (fixture)
from tests.test_v04_identity import add_account, client_for

TEMP_PW = strong_password()


async def test_financing_dates_follow_tasks_and_links_are_entities(cost: Any) -> None:  # noqa: F811
    make_entity_product_dir(cost.root, "dossier")
    pb = f"/api/v1/projects/{cost.p1}"
    await cost.admin.post(f"{pb}/reconcile")
    ent = (await cost.admin.get(f"{pb}/entities")).json()["entities"][0]
    task = ent["departments"][0]["tasks"][0]

    targets = (await cost.prod.get(f"{cost.base}/targets")).json()
    row = next(t for t in targets["tasks"] if t["id"] == task["id"])
    assert ent["name"] in row["name"] and row["status"]

    body: dict[str, Any] = {
        "name": "ICAA",
        "bindings": [{"kind": "task", "id": task["id"]}],
        "dates": [
            {
                "label": "Delivery",
                "date": "2099-01-01",
                "requirements": [{"kind": "task", "target_id": task["id"], "status": "APP"}],
            },
            {"label": "Signature", "date": "2099-02-01"},
        ],
    }
    # "Linked to" only takes entities.
    assert (await cost.prod.post(f"{cost.base}/sources", json=body)).status_code == 422
    body["bindings"] = [{"kind": "entity", "id": ent["id"]}]
    assert (await cost.prod.post(f"{cost.base}/sources", json=body)).status_code == 201

    async def dates() -> list[Any]:
        fin = (await cost.prod.get(f"{cost.base}/financing")).json()
        return list(fin["sources"][0]["dates"])

    d = await dates()
    assert [x["state"] for x in d] == ["pending", "none"]
    assert d[0]["requirements"][0]["target_name"].startswith(task["task_code"])

    ctx = await cost.app.state.project_registry.get_project(cost.p1, None)
    from app.models.project_db import Task

    async with ctx.session_factory() as db:
        (await db.get(Task, uuid.UUID(task["id"]))).status = "APP"
        await db.commit()
    assert [x["state"] for x in await dates()] == ["done", "none"]


async def test_admin_deletes_a_person(cost: Any) -> None:  # noqa: F811
    accounts = {
        a["username"]: a for a in (await cost.admin.get("/api/v1/directory/accounts")).json()
    }
    prod = accounts["prod"]["id"]
    # Executive Producer is not Admin.
    assert (await cost.boss.delete(f"/api/v1/directory/accounts/{prod}")).status_code == 403
    me = accounts["admin"]["id"] if "admin" in accounts else None
    if me:
        r = await cost.admin.delete(f"/api/v1/directory/accounts/{me}")
        assert r.status_code == 400
    assert (await cost.admin.delete(f"/api/v1/directory/accounts/{prod}")).status_code == 204
    left = {a["username"] for a in (await cost.admin.get("/api/v1/directory/accounts")).json()}
    assert "prod" not in left
    assert (await cost.prod.get("/api/v1/cost/scopes")).status_code == 401


async def test_mail_rules_welcome_and_language(cost: Any, monkeypatch: Any) -> None:  # noqa: F811
    sent: list[tuple[str, str, str, str | None]] = []

    async def fake_send(
        cfg: Any, to: str, subject: str, body: str, html: str | None = None
    ) -> None:
        sent.append((to, subject, body, html))

    from app.services import mailer

    monkeypatch.setattr(mailer, "send", fake_send)
    monkeypatch.setattr(mailer, "send_quietly", fake_send)

    r = await cost.admin.put(
        "/api/v1/directory/settings/smtp",
        json={"host": "smtp.gmail.com", "port": 587, "sender": "studio@example.com"},
    )
    assert r.status_code == 200
    r = await cost.admin.put(
        "/api/v1/directory/settings/mail",
        json={
            "welcome": True,
            "welcome_subject": "Hello {name}",
            "welcome_message": "Hi {name}, your user is {username}. <b>bold</b>",
            "notifications": True,
            "types": ["mention", "nonsense"],
            "footer": "Studio",
        },
    )
    assert r.status_code == 200, r.text
    assert r.json()["mail"]["types"] == ["mention"]
    assert (await cost.boss.put("/api/v1/directory/settings/mail", json={})).status_code == 403

    r = await cost.admin.post(
        "/api/v1/directory/accounts",
        json={
            "username": "newbie",
            "display_name": "New Bie",
            "email": "newbie@example.com",
            "password": TEMP_PW,
            "role": "artist",
            "project_uuids": [cost.p1],
        },
    )
    assert r.status_code == 201, r.text
    assert r.json()["welcome_sent"] is True
    to, subject, body, html = sent[-1]
    assert to == "newbie@example.com" and subject == "Hello New Bie"
    assert "your user is newbie" in body and TEMP_PW not in body
    assert html and "&lt;b&gt;bold&lt;/b&gt;" in html and "/login?reset=" in html

    rendered = mail_templates.render(title="T", text="a\n\nb", link="https://x/y", button="Go")
    assert "<p" in rendered[1] and "https://x/y" in rendered[0]

    # Language: one per person, five choices.
    assert (await cost.prod.get("/api/v1/directory/me/language")).json() == {"language": None}
    r = await cost.prod.put("/api/v1/directory/me/language", json={"language": "ca"})
    assert r.json() == {"language": "ca"}
    assert (await cost.sup.get("/api/v1/directory/me/language")).json() == {"language": None}
    r = await cost.prod.put("/api/v1/directory/me/language", json={"language": "it"})
    assert r.status_code == 422
    async with cost.app.state.app_session_factory() as db:
        assert (await db.get(Account, cost.ids["prod"])) is not None
    _ = (add_account, client_for)
