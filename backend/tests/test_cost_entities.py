"""Costs bound to entities, prices set from the entity side, and the spending projection."""

from __future__ import annotations

from datetime import date
from typing import Any

from app.services import cost_math as cm
from tests.conftest import make_entity_product_dir
from tests.test_v04_cost_api import add_items, cost  # noqa: F401 - fixture


def test_spending_series_has_no_gaps_and_keeps_missing_projection_empty() -> None:
    one = cm.CostLine(cm.ONE_TIME, date(2026, 1, 5), None, 10_000, 0, ())
    later = cm.CostLine(cm.ONE_TIME, date(2026, 3, 5), None, 5_000, 0, ())
    rows = cm.spending_series([one, later], [one], {"2026-04": 7_000})
    assert rows == [
        ("2026-01", 10_000, 10_000, None),
        ("2026-02", 0, 0, None),
        ("2026-03", 5_000, 0, None),
        ("2026-04", 0, 0, 7_000),
    ]
    assert cm.spending_series([], [], {}) == []


async def _entity(env: Any) -> str:
    make_entity_product_dir(env.root, "dossier")
    pb = f"/api/v1/projects/{env.p1}"
    await env.admin.post(f"{pb}/reconcile")
    return str((await env.admin.get(f"{pb}/entities")).json()["entities"][0]["id"])


async def test_bind_entity_to_new_and_existing_costs_and_change_price(cost: Any) -> None:  # noqa: F811
    ent = await _entity(cost)
    items = await add_items(cost.prod, cost.base)
    # A new cost made for the entity.
    r = await cost.prod.post(
        f"{cost.base}/items",
        json={"name": "Dossier build", "start": "2026-02-01", "amount": 250, "entities": [ent]},
    )
    assert r.status_code == 201, r.text
    assert r.json()["entities"] == [ent]
    # An existing periodical cost: binding changes its monthly price.
    rent = next(i for i in items if i["name"] == "Rent")
    r = await cost.prod.post(
        f"{cost.base}/items/{rent['id']}/entities",
        json={"entity_id": ent, "rev": rent["rev"], "price": 600},
    )
    assert r.status_code == 200, r.text
    assert r.json()["monthly"] == 600 and r.json()["entities"] == [ent]
    # A stale revision is refused.
    r = await cost.prod.post(
        f"{cost.base}/items/{rent['id']}/entities", json={"entity_id": ent, "rev": rent["rev"]}
    )
    assert r.status_code == 409
    # Unknown entities are refused.
    r = await cost.prod.post(
        f"{cost.base}/items/{rent['id']}/entities",
        json={"entity_id": "00000000-0000-0000-0000-000000000000"},
    )
    assert r.status_code == 404

    linked = (await cost.prod.get(f"/api/v1/cost/entity/{cost.p1}/{ent}/costs")).json()
    mine = next(x for x in linked if x["studio_id"] == cost.s1)
    assert {i["name"] for i in mine["items"]} == {"Dossier build", "Rent"}
    assert mine["can_write"] is True

    # Saving the cost from the grid keeps the binding; unbinding removes it.
    r = await cost.prod.delete(f"{cost.base}/items/{rent['id']}/entities/{ent}")
    assert r.status_code == 204
    linked = (await cost.prod.get(f"/api/v1/cost/entity/{cost.p1}/{ent}/costs")).json()
    mine = next(x for x in linked if x["studio_id"] == cost.s1)
    assert [i["name"] for i in mine["items"]] == ["Dossier build"]


async def test_entities_survive_a_version_restore(cost: Any) -> None:  # noqa: F811
    ent = await _entity(cost)
    item = (
        await cost.prod.post(
            f"{cost.base}/items",
            json={"name": "Build", "start": "2026-02-01", "amount": 10, "entities": [ent]},
        )
    ).json()
    v1 = (await cost.prod.post(f"{cost.base}/versions", json={"label": "one"})).json()
    await cost.prod.delete(f"{cost.base}/items/{item['id']}/entities/{ent}")
    r = await cost.prod.post(f"{cost.base}/versions/{v1['id']}/restore")
    assert r.status_code == 200, r.text
    rows = (await cost.prod.get(f"{cost.base}/items")).json()
    assert rows[0]["entities"] == [ent]


async def test_financing_shows_spent_budgeted_and_projection(cost: Any) -> None:  # noqa: F811
    items = await add_items(cost.prod, cost.base)
    server = next(i for i in items if i["name"] == "Server")
    await cost.prod.patch(
        f"{cost.base}/items/{server['id']}/paid", json={"rev": server["rev"], "paid": True}
    )
    r = await cost.prod.put(
        f"{cost.base}/projection", json={"months": {"2026-01": 1500, "2026-02": 900}}
    )
    assert r.status_code == 204, r.text
    fin = (await cost.prod.get(f"{cost.base}/financing")).json()
    sp = fin["spending"]
    jan = sp["months"].index("2026-01")
    assert sp["spent"][jan] == 1000.01
    assert sp["budgeted"][jan] > sp["spent"][jan]
    assert sp["projected"][jan] == 1500
    assert sp["projected"][sp["months"].index("2026-03")] is None
    assert fin["projection"] == {"2026-01": 1500.0, "2026-02": 900.0}
    bad = await cost.prod.put(f"{cost.base}/projection", json={"months": {"2026-13": 1}})
    assert bad.status_code == 422
    # Read-only people cannot change it.
    r = await cost.boss.patch(
        f"/api/v1/directory/accounts/{cost.ids['prod']}", json={"cost_read_only": True}
    )
    assert r.status_code == 200, r.text
    r = await cost.prod.put(f"{cost.base}/projection", json={"months": {}})
    assert r.status_code == 403
