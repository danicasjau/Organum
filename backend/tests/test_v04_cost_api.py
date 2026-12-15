from __future__ import annotations

import csv
import io
import uuid
from pathlib import Path
from typing import Any

import openpyxl
import pdfplumber
import pytest
from httpx import AsyncClient

from app.models.identity import Account, PermissionGrant
from app.services.report_export import find_browser, parse_amount, parse_date
from tests.conftest import make_entity_product_dir
from tests.test_v04_identity import add_account, client_for


@pytest.fixture
async def cost(test_app: tuple[Any, AsyncClient, str, Path], tmp_path: Path) -> Any:
    app, admin, p1, root = test_app
    p2 = (
        await admin.post("/api/v1/projects", json={"path": str(tmp_path / "p2"), "name": "Second"})
    ).json()["uuid"]

    async def studio(name: str) -> str:
        return str(
            (await admin.post("/api/v1/directory/studios", json={"name": name})).json()["id"]
        )

    s1, s2 = await studio("Influx"), await studio("Copro")
    for p in (p1, p2):
        r = await admin.put(
            f"/api/v1/directory/projects/{p}/studios",
            json=[{"studio_id": s1, "share_pct": 70}, {"studio_id": s2, "share_pct": 30}],
        )
        assert r.status_code == 200, r.text
    ids: dict[str, uuid.UUID] = {}
    for name, role in (("prod", "producer"), ("sup", "supervisor")):
        ids[name] = await add_account(app, name, role, p1)
    ids["boss"] = await add_account(app, "boss", "executive_producer")
    async with app.state.app_session_factory() as db:
        for n in ("prod", "sup"):
            acc = await db.get(Account, ids[n])
            acc.studio_id = uuid.UUID(s1)
        await db.commit()

    class Env:
        pass

    e: Any = Env()
    e.app, e.admin, e.p1, e.p2, e.s1, e.s2, e.root, e.ids = app, admin, p1, p2, s1, s2, root, ids
    e.prod, e.sup, e.boss = [await client_for(app, n) for n in ("prod", "sup", "boss")]
    e.base = f"/api/v1/cost/{p1}/{s1}"
    return e


async def add_items(c: AsyncClient, base: str) -> list[Any]:
    bodies: list[dict[str, Any]] = [
        {"name": "Server", "type": "one_time", "start": "2026-01-10", "amount": 1000.01},
        {
            "name": "Licences",
            "type": "limited",
            "start": "2026-01-01",
            "end": "2026-03-31",
            "amount": 100,
            "tags": ["bills", "new tag"],
        },
        {
            "name": "Rent",
            "type": "periodical",
            "start": "2026-01-01",
            "end": "2026-06-30",
            "monthly": 500,
            "tags": ["rent"],
            "eventualities": [{"delta": -50.5, "date": "2026-02-01", "reason": "discount"}],
        },
    ]
    out = []
    for b in bodies:
        r = await c.post(f"{base}/items", json=b)
        assert r.status_code == 201, r.text
        out.append(r.json())
    return out


async def test_access_by_role_project_and_studio(cost: Any) -> None:
    async def scopes(c: AsyncClient) -> set[tuple[str, str]]:
        r = await c.get("/api/v1/cost/scopes")
        return {(x["project_uuid"], x["studio_id"]) for x in r.json()}

    assert await scopes(cost.prod) == {(cost.p1, cost.s1)}
    assert len(await scopes(cost.boss)) == len(await scopes(cost.admin)) == 4
    assert (await cost.sup.get("/api/v1/cost/scopes")).status_code == 403
    paths = ("financing", "items", "cashflow", "versions", "export/all.csv", "targets")
    for path in paths:
        assert (await cost.sup.get(f"{cost.base}/{path}")).status_code == 403
        for p, s in ((cost.p1, cost.s2), (cost.p2, cost.s1)):
            r = await cost.prod.get(f"/api/v1/cost/{p}/{s}/{path}")
            assert r.status_code == 403, (path, r.text)
        assert (await cost.prod.get(f"{cost.base}/{path}")).status_code == 200, path
    for path in ("overview", "export.csv"):
        assert (await cost.prod.get(f"/api/v1/cost/super/{path}")).status_code == 403
        assert (await cost.boss.get(f"/api/v1/cost/super/{path}")).status_code == 200

    # A grant opens another studio at its own level, and a tab can be hidden.
    async with cost.app.state.app_session_factory() as db:

        def grant(rt: str, rid: str, effect: str) -> PermissionGrant:
            return PermissionGrant(
                project_uuid=cost.p1,
                subject_type="user",
                subject_id=str(cost.ids["prod"]),
                resource_type=rt,
                resource_id=rid,
                effect=effect,
                level="view",
            )

        db.add(grant("cost_studio", cost.s2, "allow"))
        db.add(grant("cost_tab", "saves", "deny"))
        await db.commit()
    other = f"/api/v1/cost/{cost.p1}/{cost.s2}"
    assert (await cost.prod.get(f"{other}/items")).status_code == 200
    assert (await cost.prod.put(f"{other}/budget", json={"total_budget": 1})).status_code == 403
    assert (await cost.prod.get(f"{cost.base}/versions")).status_code == 403
    csv_all = (await cost.prod.get(f"{cost.base}/export/all.csv")).text
    assert "Saves" not in csv_all and "Spending" in csv_all


async def test_read_only_flag(cost: Any) -> None:
    r = await cost.boss.patch(
        f"/api/v1/directory/accounts/{cost.ids['prod']}", json={"cost_read_only": True}
    )
    assert r.status_code == 200, r.text
    assert (await cost.prod.get(f"{cost.base}/items")).status_code == 200
    r = await cost.prod.post(f"{cost.base}/items", json={"name": "x", "start": "2026-01-01"})
    assert r.status_code == 403
    r = await cost.prod.put(f"{cost.base}/budget", json={"total_budget": 1})
    assert r.status_code == 403


async def test_totals_match_between_grid_cashflow_and_every_export(cost: Any) -> None:
    items = await add_items(cost.prod, cost.base)
    total = round(sum(i["projected"] for i in items), 2)
    assert total == round(1000.01 + 100 + 3000 - 50.5, 2)
    flow = (await cost.prod.get(f"{cost.base}/cashflow")).json()
    assert flow["cumulative"][-1] == total
    assert round(sum(flow["spent"]), 2) == total

    raw = (await cost.prod.get(f"{cost.base}/export/spending.csv")).content.decode("utf-8-sig")
    rows = list(csv.reader(io.StringIO(raw)))
    col = rows[1].index("Projected total")
    assert float(next(r for r in rows if r and r[0] == "TOTAL")[col]) == total

    x = (await cost.prod.get(f"{cost.base}/export/all.xlsx")).content
    wb = openpyxl.load_workbook(io.BytesIO(x))
    last = [c.value for c in list(wb["Cashflow"].rows)[-1]]
    assert last[0] == "Cumulative from start" and round(float(str(last[-1])), 2) == total

    over = (await cost.boss.get("/api/v1/cost/super/overview")).json()
    mine = next(
        s for s in over["scopes"] if (s["project_uuid"], s["studio_id"]) == (cost.p1, cost.s1)
    )
    assert mine["projected"] == total and mine["share_pct"] == 70


async def test_pdf_export_contains_the_same_total(cost: Any) -> None:
    if find_browser(None) is None:
        pytest.skip("no Chromium-based browser available")
    await add_items(cost.prod, cost.base)
    r = await cost.prod.get(f"{cost.base}/export/all.pdf")
    assert r.status_code == 200, r.text
    with pdfplumber.open(io.BytesIO(r.content)) as pdf:
        text = "\n".join(p.extract_text() for p in pdf.pages)
    assert "4049.51" in text and "Cashflow" in text and "ORGANUM" in text


async def test_exports_neutralize_formulas_and_html(cost: Any) -> None:
    await cost.prod.post(
        f"{cost.base}/items",
        json={"name": "=HYPERLINK(1)", "start": "2026-01-01", "amount": -5},
    )
    raw = (await cost.prod.get(f"{cost.base}/export/spending.csv")).content.decode("utf-8-sig")
    assert "'=HYPERLINK" in raw and ",-5.00," in raw


async def test_move_rules_power_and_stale_edits(cost: Any) -> None:
    one, lim, per = await add_items(cost.prod, cost.base)

    async def move(i: Any, start: str, end: str | None) -> Any:
        return await cost.prod.patch(
            f"{cost.base}/items/{i['id']}/move", json={"rev": i["rev"], "start": start, "end": end}
        )

    r = (await move(lim, "2026-01-01", "2026-04-30")).json()
    assert r["projected"] == 100 and set(r["months"].values()) == {25}
    r = (await move(per, "2026-01-01", "2026-03-31")).json()
    assert r["projected"] == 1500 - 50.5
    r = (await move(one, "2026-05-01", "2026-09-01")).json()
    assert r["end"] is None and r["projected"] == 1000.01
    assert (await move(one, "2026-06-01", None)).status_code == 409  # stale revision
    r = await cost.prod.put(
        f"{cost.base}/items/{lim['id']}",
        json={"rev": 1, "name": "X", "start": "2026-01-01", "amount": 1},
    )
    assert r.status_code == 409

    # Refuse the producer "schedule.drag" in this project: dates lock, everything else works.
    me = (await cost.prod.get("/api/v1/auth/me")).json()["account_id"]
    r = await cost.boss.put(
        f"/api/v1/directory/projects/{cost.p1}/members/{me}",
        json={"role_override": None, "extra_permissions": {"schedule.drag": "deny"}},
    )
    assert r.status_code == 204, r.text
    cur = {i["id"]: i for i in (await cost.prod.get(f"{cost.base}/items")).json()}[lim["id"]]
    assert (await move(cur, "2026-01-01", "2026-05-31")).status_code == 403
    body = {k: cur[k] for k in ("rev", "name", "type", "start", "end", "amount", "tags")}
    r = await cost.prod.put(f"{cost.base}/items/{lim['id']}", json={**body, "end": "2026-05-31"})
    assert r.status_code == 403
    r = await cost.prod.put(f"{cost.base}/items/{lim['id']}", json={**body, "name": "Renamed"})
    assert r.status_code == 200, r.text


async def test_requirement_alerts_follow_task_status(cost: Any) -> None:
    make_entity_product_dir(cost.root, "dossier")
    pb = f"/api/v1/projects/{cost.p1}"
    await cost.admin.post(f"{pb}/reconcile")
    ent = (await cost.admin.get(f"{pb}/entities")).json()["entities"][0]
    task = ent["departments"][0]["tasks"][0]
    a, b = str(uuid.uuid4()), str(uuid.uuid4())

    def body(day: str) -> dict[str, Any]:
        def req(rid: str, dep: str | None) -> dict[str, Any]:
            return {"id": rid, "kind": "entity", "target_id": ent["id"], "depends_on": dep}

        return {
            "name": "ICEC",
            "expected": 100,
            "dates": [{"label": "d", "date": day, "requirements": [req(a, None), req(b, a)]}],
        }

    sid = (await cost.prod.post(f"{cost.base}/sources", json=body("2099-01-01"))).json()["id"]

    async def source() -> Any:
        return (await cost.prod.get(f"{cost.base}/financing")).json()["sources"][0]

    s = await source()
    reqs = s["dates"][0]["requirements"]
    assert s["alert"] is None  # client-made ids are replaced, so nothing is linked yet
    body2 = body("2099-01-01")
    for r, saved, dep in zip(
        body2["dates"][0]["requirements"], reqs, (None, reqs[0]["id"]), strict=True
    ):
        r["id"], r["depends_on"] = saved["id"], dep
    body2["dates"][0]["id"] = s["dates"][0]["id"]
    assert (await cost.prod.put(f"{cost.base}/sources/{sid}", json=body2)).status_code == 204
    assert (await source())["alert"] == "yellow"
    body2["dates"][0]["date"] = "2020-01-01"
    assert (await cost.prod.put(f"{cost.base}/sources/{sid}", json=body2)).status_code == 204
    assert (await source())["alert"] == "red"
    r = await cost.admin.post(
        f"{pb}/tasks/{task['id']}/transition", json={"to_status": "APP", "comment": "ok"}
    )
    ctx = await cost.app.state.project_registry.get_project(cost.p1, None)
    from app.models.project_db import Task

    async with ctx.session_factory() as db:
        (await db.get(Task, uuid.UUID(task["id"]))).status = "APP"
        await db.commit()
    s = await source()
    assert s["alert"] is None and s["dates"][0]["satisfied"]
    _ = r


async def test_versions_diff_master_restore_and_overlap(cost: Any) -> None:
    items = await add_items(cost.prod, cost.base)
    await cost.prod.post(f"{cost.base}/sources", json={"name": "ICEC", "expected": 10})
    v1 = (await cost.prod.post(f"{cost.base}/versions", json={"label": "first"})).json()
    assert v1["number"] == 1 and len(v1["diff"]["changes"]) == 4
    i = items[0]
    body = {"name": i["name"], "start": i["start"], "amount": 2000}
    await cost.prod.put(f"{cost.base}/items/{i['id']}", json=body)
    await cost.boss.put(f"{cost.base}/items/{i['id']}", json={**body, "amount": 3000})
    await cost.prod.delete(f"{cost.base}/items/{items[1]['id']}")

    state = (await cost.prod.get(f"{cost.base}/versions")).json()
    acts = {(c["name"], c["action"]) for c in state["diff"]["changes"]}
    assert acts == {("Server", "changed"), ("Licences", "removed")}
    assert state["diff"]["before"]["projected"] == 4049.51
    assert any(c["kind"] == "overlap" for c in state["conflicts"])

    m = f"{cost.base}/versions/{v1['id']}"
    assert (await cost.prod.post(f"{m}/master")).status_code == 204
    r = await cost.prod.post(f"{m}/restore")
    assert r.status_code == 200, r.text
    state = (await cost.prod.get(f"{cost.base}/versions")).json()
    # Unsaved work was kept as v2; the restored copy is v3; v1 is still the only master.
    assert [v["number"] for v in state["versions"]] == [3, 2, 1]
    assert [v["is_master"] for v in state["versions"]] == [False, False, True]
    assert state["diff"]["changes"] == []
    assert state["current"]["projected"] == 4049.51
    audit = (await cost.boss.get(f"/api/v1/directory/audit?project_uuid={cost.p1}")).json()
    assert {"cost.master", "cost.version.restored"} <= {a["action"] for a in audit}


async def test_attachments_are_checked_by_content(cost: Any) -> None:
    i = (await add_items(cost.prod, cost.base))[0]
    url = f"{cost.base}/items/{i['id']}/attachments"
    bad = await cost.prod.post(url, files={"file": ("a.pdf", b"<html>", "application/pdf")})
    assert bad.status_code == 400
    ok = await cost.prod.post(url, files={"file": ("a.pdf", b"%PDF-1.4", "application/pdf")})
    assert ok.status_code == 201
    att = f"{cost.base}/attachments/{ok.json()['id']}"
    assert (await cost.prod.get(att)).content == b"%PDF-1.4"
    assert (await cost.sup.get(att)).status_code == 403
    cross = f"/api/v1/cost/{cost.p1}/{cost.s2}/attachments/{ok.json()['id']}"
    assert (await cost.boss.get(cross)).status_code == 404


async def test_import_csv_preview_errors_duplicates_and_commit(cost: Any) -> None:
    raw = (
        "Concepto;Fecha;Importe;Tags\n"
        "Cámara;01/02/2026;1.234,56;rent\n"
        "Cámara;01/02/2026;1234,56;rent\n"
        ";bad;xx;\n"
    ).encode()
    p = await cost.prod.post(f"{cost.base}/import/parse", files={"file": ("a.csv", raw)})
    parsed = p.json()
    assert parsed["mapping"] == {"name": 0, "start": 1, "amount": 2, "tags": 3}
    body = {"mapping": parsed["mapping"], "rows": parsed["rows"]}
    pre = (await cost.prod.post(f"{cost.base}/import/preview", json=body)).json()["rows"]
    assert pre[0]["item"]["amount"] == 1234.56 and not pre[0]["duplicate"]
    assert pre[1]["duplicate"] and len(pre[2]["errors"]) == 3
    r = await cost.prod.post(f"{cost.base}/import/commit", json=body)
    assert r.status_code == 400
    r = await cost.prod.post(f"{cost.base}/import/commit", json={**body, "skip": [1, 2]})
    assert r.json() == {"created": 1}
    assert len((await cost.prod.get(f"{cost.base}/items")).json()) == 1


async def test_import_reads_its_own_xlsx_and_pdf_tables(cost: Any) -> None:
    await add_items(cost.prod, cost.base)
    formats = ["xlsx"] + (["pdf"] if find_browser(None) else [])
    for fmt in formats:
        data = (await cost.prod.get(f"{cost.base}/export/spending.{fmt}")).content
        r = await cost.prod.post(f"{cost.base}/import/parse", files={"file": (f"a.{fmt}", data)})
        assert r.status_code == 200, r.text
        assert "Server" in {row[0] for row in r.json()["rows"]}, fmt


@pytest.mark.parametrize(
    ("text", "value"),
    [
        ("1.234,56", "1234.56"),
        ("1,234.56", "1234.56"),
        ("1234,5", "1234.5"),
        ("1.234", "1234"),
        ("0.125", "0.125"),
        ("(200)", "-200"),
        ("1 200 EUR", "1200"),
        ("-3.5", "-3.5"),
        ("abc", None),
    ],
)
def test_parse_amount(text: str, value: str | None) -> None:
    got = parse_amount(text)
    assert (str(got) if got is not None else None) == value


def test_parse_date() -> None:
    assert str(parse_date("31/12/2026")) == "2026-12-31"
    assert parse_date("31/31/2026") is None
