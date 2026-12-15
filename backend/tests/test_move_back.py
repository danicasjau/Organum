"""Moving a task back to an earlier status, and the warning about the tasks it affects."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from app.services.workflow import (
    TaskWorkflowState,
    WorkflowActor,
    WorkflowPolicy,
    evaluate_allowed_transitions,
    validate_transition,
)
from tests.test_phase7b_tasks_links import _setup_phase7b_project


def test_earlier_steps_need_reopen_or_force() -> None:
    state = TaskWorkflowState(status="P_SUP", needs_lead_review=False, needs_sup_review=True)
    boss = WorkflowActor(role_name="producer", grants={"task.status.force": "role:producer"})
    back = {
        o.to: o.action
        for o in evaluate_allowed_transitions(state, boss, WorkflowPolicy())
        if o.action == "move_back"
    }
    # Only the review stages this task uses; P_LEAD is off.
    assert back == {"WTG": "move_back", "RDY": "move_back", "IP": "move_back"}
    artist = WorkflowActor(role_name="artist", grants={"task.status.submit": "capacity:artist"})
    assert all(
        o.action != "move_back"
        for o in evaluate_allowed_transitions(state, artist, WorkflowPolicy())
    )
    # Back from approved clears the finish date; no comment needed.
    res = validate_transition(
        TaskWorkflowState(status="APP"), boss, WorkflowPolicy(), "IP", comment=None
    )
    assert (res.action, res.clear_actual_finish) == ("move_back", True)


@pytest.mark.asyncio
async def test_moving_back_warns_about_dependents_and_leaves_them_blocked(tmp_path: Path) -> None:
    _app, p, _root, admin, meta = await _setup_phase7b_project(tmp_path)
    base = f"/api/v1/projects/{p}"
    r = await admin.patch(f"{base}/project/settings", json={"require_version_to_submit": False})
    assert r.status_code == 200, r.text
    ent = await admin.post(
        f"{base}/entities", json={"name": "back_ent", "department_ids": [meta["depts"]["Lighting"]]}
    )
    assert ent.status_code == 201, ent.text

    async def new_task(name: str) -> str:
        r = await admin.post(
            f"{base}/tasks",
            json={
                "entity_id": ent.json()["id"],
                "department_id": meta["depts"]["Lighting"],
                "name": name,
                "needs_lead_review": False,
                "needs_sup_review": False,
                "needs_client_review": False,
            },
        )
        assert r.status_code == 201, r.text
        return str(r.json()["id"])

    async def status(tid: str) -> str:
        return str((await admin.get(f"{base}/tasks/{tid}")).json()["status"])

    async def move(tid: str, to: str, **extra: Any) -> None:
        r = await admin.post(f"{base}/tasks/{tid}/transition", json={"to": to, **extra})
        assert r.status_code == 200, r.text

    up, ready, started = await new_task("up"), await new_task("ready"), await new_task("started")
    for down in (ready, started):
        r = await admin.put(
            f"{base}/tasks/{down}/dependencies",
            json={"dependencies": [{"upstream_task_id": up, "threshold": "APP"}]},
        )
        assert r.status_code == 200, r.text
    if await status(up) == "WTG":
        await move(up, "RDY")
    await move(up, "IP")
    await move(up, "APP")
    for down in (ready, started):
        if await status(down) == "WTG":
            await move(down, "RDY")
    await move(started, "IP")

    detail = (await admin.get(f"{base}/tasks/{up}")).json()
    assert {"to": "IP", "action": "move_back"}.items() <= next(
        o for o in detail["allowed_transitions"] if o["to"] == "IP"
    ).items()
    impact = (await admin.get(f"{base}/tasks/{up}/transition-impact", params={"to": "IP"})).json()
    assert {(i["task_id"], i["effect"]) for i in impact} == {
        (ready, "blocked"),
        (started, "conflict"),
    }
    # Moving forward or sideways without breaking anything warns about nothing.
    assert (
        await admin.get(f"{base}/tasks/{ready}/transition-impact", params={"to": "IP"})
    ).json() == []

    await move(up, "IP")
    assert await status(up) == "IP"
    # Nothing is demoted behind the user's back: both now show the unmet dependency.
    for down, was in ((ready, "RDY"), (started, "IP")):
        d = (await admin.get(f"{base}/tasks/{down}")).json()
        assert (d["status"], d["blocked_upstream"]) == (was, True)
