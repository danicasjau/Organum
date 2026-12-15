"""§6 annotations, §7 share links and §8 notifications through the real API."""

from __future__ import annotations

import io
import uuid
from datetime import UTC, date, datetime, timedelta
from pathlib import Path
from typing import Any

import openpyxl
import pytest
from httpx import ASGITransport, AsyncClient
from PIL import Image
from pypdf import PdfReader, PdfWriter

from app.api.v1.share_routes import MAX_LIFE, clamp_expiry, is_live, sweep
from app.models.identity import Account
from app.models.social import ShareLink
from app.models.visibility import FolderSetting
from app.services import mailer, notify
from app.services.auth_service import reset_lockouts
from tests.conftest import make_entity_product_dir, strong_password
from tests.test_v04_identity import add_account, client_for

GUEST_PW = strong_password()
SMTP_PW = strong_password()


@pytest.fixture
async def env(test_app: tuple[Any, AsyncClient, str, Path]) -> Any:
    app, admin, p1, root = test_app
    d = make_entity_product_dir(root, "box/hero")
    Image.new("RGB", (16, 16), (200, 0, 0)).save(d / "still.png")
    w = PdfWriter()
    w.add_blank_page(600, 800)
    w.add_blank_page(600, 800).rotate(90)
    w.write(d / "script.pdf")
    (d / "plan.csv").write_text("a,b\n1,=2\n", encoding="utf-8")
    wb = openpyxl.Workbook()
    wb.active["A1"] = "hello"
    wb.save(d / "budget.xlsx")
    base = f"/api/v1/projects/{p1}"
    await admin.post(f"{base}/reconcile")
    ent = (await admin.get(f"{base}/entities")).json()["entities"][0]
    task = ent["departments"][0]["tasks"][0]
    files = {f["filename"]: f["id"] for f in task["product"]["versions"][0]["files"]}

    class Env:
        pass

    e: Any = Env()
    e.app, e.admin, e.p1, e.base, e.ent, e.task, e.files = app, admin, p1, base, ent, task, files
    for n, role in (("prod", "producer"), ("prod2", "producer"), ("art", "artist")):
        await add_account(app, n, role, p1)
        setattr(e, n, await client_for(app, n))
        await getattr(e, n).get(f"{base}/entities")
    users = {u["username"]: u["id"] for u in (await admin.get(f"{base}/users")).json()}
    e.users = users
    return e


async def assign(e: Any, *names: str, by: AsyncClient | None = None, scope: str = "none") -> None:
    r = await (by or e.admin).put(
        f"{e.base}/tasks/{e.task['id']}/assignments",
        json={"assignments": [{"user_id": e.users[n], "assignment_role": "artist"} for n in names]},
        headers={"X-Notify": scope},
    )
    assert r.status_code == 200, r.text


async def hide(e: Any) -> None:
    ctx = await e.app.state.project_registry.get_project(e.p1, None)
    async with ctx.session_factory() as db:
        db.add(FolderSetting(rel_path="box", visibility="restricted"))
        await db.commit()


# --- §6 -----------------------------------------------------------------------------------


async def test_notes_privacy_threads_and_permissions(env: Any) -> None:
    url = f"{env.base}/files/{env.files['script.pdf']}/notes"
    hl = {"kind": "highlight", "data": {"rects": [{"x": 0.1, "y": 0.1, "w": 0.2, "h": 0.05}]}}
    private = (await env.prod.post(url, json={**hl, "visibility": "private"})).json()
    shared = (await env.prod.post(url, json={**hl, "text": "look"})).json()
    seen = (await env.prod2.get(url)).json()
    assert [n["id"] for n in seen] == [shared["id"]] and not seen[0]["mine"]
    assert (await env.prod2.patch(f"{url}/{private['id']}", json={"text": "x"})).status_code == 404
    assert (await env.prod2.patch(f"{url}/{shared['id']}", json={"text": "x"})).status_code == 403
    assert (
        await env.prod2.patch(f"{url}/{shared['id']}", json={"resolved": True})
    ).status_code == 200
    r = await env.prod2.post(
        url, json={"kind": "reply", "parent_id": shared["id"], "text": "ok", "page": 99}
    )
    assert r.json()["page"] == 1
    r = await env.prod2.post(
        url, json={"kind": "reply", "parent_id": private["id"], "text": "sneaky"}
    )
    assert r.status_code == 404
    assert (await env.prod.post(url, json={"kind": "highlight"})).status_code == 400
    assert (await env.prod.post(url, json={**hl, "color": "red;"})).status_code == 422
    # Making the note private hides the replies too.
    await env.prod.patch(f"{url}/{shared['id']}", json={"visibility": "private"})
    assert (await env.prod2.get(url)).json() == []
    # An artist without this task cannot comment; hidden entities expose nothing.
    assert (await env.art.post(url, json=hl)).status_code == 403
    await hide(env)
    for path in ("notes", "annotated.pdf", "sheets", "annotated.xlsx"):
        r = await env.prod.get(f"{env.base}/files/{env.files['script.pdf']}/{path}")
        assert r.status_code == 404, path


async def test_pdf_export_standard_and_flattened(env: Any) -> None:
    fid = env.files["script.pdf"]
    url = f"{env.base}/files/{fid}/notes"
    rect = {"x": 0.1, "y": 0.2, "w": 0.3, "h": 0.1}
    for body in (
        {"kind": "highlight", "data": {"rects": [rect]}, "color": "#00ff00", "text": "hi"},
        {"kind": "draw", "data": {"strokes": [[[0.1, 0.1], [0.5, 0.5]]]}},
        {"kind": "note", "data": {"x": 0.5, "y": 0.5}, "text": "paren ) Tj ñ"},
        {"kind": "highlight", "data": {"rects": [rect]}, "page": 2},
    ):
        assert (await env.prod.post(url, json=body)).status_code == 201
    original = (await env.prod.get(f"{env.base}/files/{fid}/content")).content
    r = await env.prod.get(f"{env.base}/files/{fid}/annotated.pdf")
    pdf = PdfReader(io.BytesIO(r.content))
    kinds = [a.get_object()["/Subtype"] for a in pdf.pages[0]["/Annots"]]
    assert kinds == ["/Highlight", "/Ink", "/Text"]
    box = [float(v) for v in pdf.pages[0]["/Annots"][0].get_object()["/Rect"]]
    assert box == pytest.approx([60, 560, 240, 640])
    # Page 2 is displayed rotated by 90 degrees: the same spot lands elsewhere in PDF space.
    rot = [float(v) for v in pdf.pages[1]["/Annots"][0].get_object()["/Rect"]]
    assert rot == pytest.approx([120, 80, 180, 320])
    r = await env.prod.get(f"{env.base}/files/{fid}/annotated.pdf?flatten=true")
    flat = PdfReader(io.BytesIO(r.content))
    assert "/Annots" not in flat.pages[0]
    assert "paren ) Tj ñ" in flat.pages[0].extract_text()
    assert (await env.prod.get(f"{env.base}/files/{fid}/content")).content == original


async def test_sheet_view_and_annotated_export(env: Any) -> None:
    for name in ("plan.csv", "budget.xlsx"):
        fid = env.files[name]
        sheets = (await env.prod.get(f"{env.base}/files/{fid}/sheets")).json()
        assert sheets[0]["rows"][0][0] in ("a", "hello")
        body = {"kind": "cell", "data": {"row": 0, "col": 0}, "color": "#ff8800", "text": "check"}
        assert (await env.prod.post(f"{env.base}/files/{fid}/notes", json=body)).status_code == 201
        raw = (await env.prod.get(f"{env.base}/files/{fid}/annotated.xlsx")).content
        ws = openpyxl.load_workbook(io.BytesIO(raw)).worksheets[0]
        assert ws["A1"].fill.start_color.rgb == "FFFF8800"
        assert "check" in ws["A1"].comment.text
        if name == "plan.csv":
            assert ws["B2"].data_type == "s"


# --- §7 -----------------------------------------------------------------------------------


def test_expiry_is_clamped_to_seven_days_from_creation() -> None:
    t0 = datetime(2026, 1, 1, tzinfo=UTC)
    assert clamp_expiry(t0, None) == t0 + MAX_LIFE
    assert clamp_expiry(t0, t0 + timedelta(days=30)) == t0 + MAX_LIFE
    assert clamp_expiry(t0, t0 + timedelta(days=2)) == t0 + timedelta(days=2)
    # Even a tampered row cannot outlive the limit.
    link = ShareLink(created_at=t0, expires_at=t0 + timedelta(days=99))
    assert is_live(link, t0 + MAX_LIFE - timedelta(seconds=1))
    assert not is_live(link, t0 + MAX_LIFE)
    link.revoked_at = t0
    assert not is_live(link, t0)


async def share(e: Any, client: AsyncClient | None = None, **kw: Any) -> Any:
    body = {
        "project_uuid": e.p1,
        "title": "Review",
        "password": GUEST_PW,
        "items": [
            {"file_id": e.files["still.png"], "related": [1], "comment": "first"},
            {"file_id": e.files["script.pdf"]},
        ],
        **kw,
    }
    return await (client or e.prod).post("/api/v1/share/links", json=body)


async def guest(e: Any, url: str, password: str = GUEST_PW) -> tuple[AsyncClient, str, int]:
    token = url.rsplit("/", 1)[1]
    c = AsyncClient(transport=ASGITransport(app=e.app), base_url="http://test")
    r = await c.post(
        f"/api/v1/guest/{token}/enter",
        json={"password": password, "name": "Gina", "email": "gina@example.com"},
    )
    return c, f"/api/v1/guest/{token}", r.status_code


async def test_guest_review_flow_and_isolation(env: Any) -> None:
    await assign(env, "art")
    link = (await share(env)).json()
    assert len(link["url"].rsplit("/", 1)[1]) >= 43  # 256 bits
    c, g, status = await guest(env, link["url"])
    assert status == 204
    view = (await c.get(g)).json()
    still, pdf = view["items"]
    assert still["related"] == [pdf["id"]] and still["kind"] == "image" and pdf["kind"] == "pdf"
    assert "file_id" not in still and env.files["still.png"] not in str(view)
    r = await c.get(f"{g}/items/{still['id']}/view")
    assert r.status_code == 200 and r.headers["cache-control"] == "private, no-store"
    assert (await c.get(f"{g}/items/{still['id']}/thumbnail")).status_code == 200
    assert (await c.get(f"{g}/items/{still['id']}/download")).status_code == 403
    r = await c.post(f"{g}/items/{pdf['id']}/comments", json={"body": "nice", "page": 1})
    assert r.status_code == 201 and r.json()["guest"]
    # The guest session opens nothing else.
    for path in (
        "/api/v1/auth/me",
        "/api/v1/directory/projects",
        f"{env.base}/entities",
        f"{env.base}/files/{env.files['still.png']}/content",
        "/api/v1/share/links",
        "/api/v1/notifications",
        "/api/v1/cost/scopes",
    ):
        assert (await c.get(path)).status_code == 401, path
    # Another link's items and another link's session are refused.
    other = (await share(env)).json()
    og = f"/api/v1/guest/{other['url'].rsplit('/', 1)[1]}"
    assert (await c.get(og)).status_code == 403
    oid = other["items"][0]["id"]
    assert (await c.get(f"{g}/items/{oid}/view")).status_code == 404
    # Assignee and creator are notified, and the comment shows in the item's thread.
    for who in (env.art, env.prod):
        types = [n["type"] for n in (await who.get("/api/v1/notifications")).json()]
        assert types.count("guest_comment") == 1
    thread = await env.prod.get(
        f"/api/v1/share/files/{env.p1}/{env.files['script.pdf']}/guest-comments"
    )
    assert thread.json()[0]["author"] == "Gina"


async def test_revoked_expired_and_wrong_password(env: Any) -> None:
    link = (await share(env, allow_comments=False, allow_download=True)).json()
    c, g, _ = await guest(env, link["url"])
    item = (await c.get(g)).json()["items"][0]["id"]
    assert (await c.get(f"{g}/items/{item}/download")).status_code == 200
    r = await c.post(f"{g}/items/{item}/comments", json={"body": "x"})
    assert r.status_code == 403
    assert (await env.prod2.post(f"/api/v1/share/links/{link['id']}/revoke")).status_code == 404
    assert (await env.prod.post(f"/api/v1/share/links/{link['id']}/revoke")).status_code == 204
    for path in (g, f"{g}/items/{item}/view", f"{g}/items/{item}/download"):
        assert (await c.get(path)).status_code == 404, path

    link = (await share(env)).json()
    c, g, _ = await guest(env, link["url"])
    async with env.app.state.app_session_factory() as db:
        row = await db.get(ShareLink, uuid.UUID(link["id"]))
        row.created_at = datetime.now(UTC) - MAX_LIFE
        row.expires_at = datetime.now(UTC) + timedelta(days=5)
        await db.commit()
    assert (await c.get(g)).status_code == 404
    r = await env.prod.post(
        f"/api/v1/share/links/{link['id']}/extend", json={"expires_at": "2099-01-01T00:00:00Z"}
    )
    assert r.status_code == 400

    link = (await share(env, expires_at="2099-01-01T00:00:00Z")).json()
    assert link["expires_at"] == link["max_expires_at"]
    for _ in range(5):
        assert (await guest(env, link["url"], "nope"))[2] == 403
    assert (await guest(env, link["url"]))[2] == 429  # right password, but locked
    reset_lockouts()
    assert (await guest(env, "x/" + "A" * 43))[2] == 404


async def test_link_never_shows_more_than_its_creator(env: Any) -> None:
    link = (await share(env)).json()
    c, g, _ = await guest(env, link["url"])
    item = (await c.get(g)).json()["items"][0]["id"]
    await hide(env)
    assert (await c.get(g)).json()["items"] == []
    assert (await c.get(f"{g}/items/{item}/view")).status_code == 404
    r = await c.post(f"{g}/items/{item}/comments", json={"body": "x"})
    assert r.status_code == 404
    assert (await share(env)).status_code == 404


async def test_sweep_warns_once_then_expires(env: Any, monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[tuple[str, str]] = []

    async def fake(_cfg: Any, to: str, subject: str, _body: str, _html: str | None = None) -> None:
        sent.append((to, subject))

    monkeypatch.setattr(mailer, "send_quietly", fake)
    r = await env.admin.put(
        "/api/v1/directory/settings/smtp",
        json={"host": "mail.test", "sender": "o@test.com", "password": SMTP_PW},
    )
    assert SMTP_PW not in r.text and r.json()["smtp"]["has_password"]
    link = (await share(env, invite=["gina@example.com"])).json()
    assert link["emails_sent"] and sent == [("gina@example.com", "Review: Review")]
    assert (await share(env, invite=["a@b.c\nBcc: x@y.z"])).status_code == 400
    cfg = env.app.state.settings
    now = datetime.now(UTC)
    async with env.app.state.app_session_factory() as db:
        for days in (1, 6.5, 6.6, 8):
            await sweep(db, cfg, now + timedelta(days=days))
        row = await db.get(ShareLink, uuid.UUID(link["id"]))
        assert row.warned_at and row.expired_at
    assert [s for s in sent if s[1].startswith("Expires")] == [
        ("gina@example.com", "Expires soon: Review")
    ]
    inbox = (await env.prod.get("/api/v1/notifications?type=share_expiry")).json()
    assert len(inbox) == 1
    audit = (await env.admin.get("/api/v1/directory/audit")).json()
    assert {"share.created", "share.expired"} <= {a["action"] for a in audit}


# --- §8 -----------------------------------------------------------------------------------


async def inbox(c: AsyncClient) -> list[tuple[str, str]]:
    return [(n["type"], n["title"]) for n in (await c.get("/api/v1/notifications")).json()]


async def test_comment_mention_status_dates_and_scope(env: Any) -> None:
    t = f"{env.base}/tasks/{env.task['id']}"
    await assign(env, "art", "prod", scope="involved")
    assert [k for k, _ in await inbox(env.art)] == ["assignment"]
    await assign(env, "art", "prod", scope="involved")  # nothing changed, nothing sent
    assert len(await inbox(env.art)) == 1
    await env.prod.post(f"{t}/comments", json={"body": "hey @prod2 and @art"})
    assert [k for k, _ in await inbox(env.art)] == ["mention", "assignment"]
    assert [k for k, _ in await inbox(env.prod2)] == ["mention"]
    assert "mention" not in [k for k, _ in await inbox(env.prod)]  # never to oneself

    async def dates(day: int, scope: str) -> None:
        r = await env.admin.patch(
            t,
            json={"ideal_start_date": date(2026, 1, day).isoformat()},
            headers={"X-Notify": scope},
        )
        assert r.status_code == 200, r.text

    await dates(5, "none")
    assert "dates" not in [k for k, _ in await inbox(env.art)]
    await dates(6, "involved")
    assert next(k for k, _ in await inbox(env.art)) == "dates"
    unread = (await env.art.get("/api/v1/notifications/unread-count")).json()["count"]
    assert unread == 3
    await env.art.post("/api/v1/notifications/read", json={"all": True})
    assert (await env.art.get("/api/v1/notifications/unread-count")).json()["count"] == 0
    # Reading one's own list never touches someone else's.
    assert (await env.prod2.get("/api/v1/notifications/unread-count")).json()["count"] == 1


async def test_prefs_mute_and_notify_toggle(env: Any) -> None:
    t = f"{env.base}/tasks/{env.task['id']}"
    await assign(env, "art")
    w = f"/api/v1/notifications/watch/{env.p1}/{env.task['id']}"
    assert (await env.art.get(w)).json()["enabled"]
    r = await env.prod2.put(w, json={"enabled": True})
    assert {p["name"] for p in r.json()["participants"]} == {"Art", "Prod2"}
    await env.art.put(w, json={"enabled": False})
    await env.prod.post(f"{t}/comments", json={"body": "one"})
    assert await inbox(env.art) == [] and len(await inbox(env.prod2)) == 1
    await env.prod2.put(
        "/api/v1/notifications/prefs", json={"key": "type:comment", "enabled": False}
    )
    await env.prod.post(f"{t}/comments", json={"body": "two"})
    assert len(await inbox(env.prod2)) == 1
    r = await env.prod2.put(
        "/api/v1/notifications/prefs", json={"key": f"project:{env.p1}", "enabled": False}
    )
    await env.prod.post(f"{t}/comments", json={"body": "@prod2"})
    assert len(await inbox(env.prod2)) == 1
    r = await env.art.put("/api/v1/notifications/prefs", json={"key": "type:x", "enabled": True})
    assert r.status_code == 400


async def test_never_notify_about_what_cannot_be_seen(env: Any) -> None:
    t = f"{env.base}/tasks/{env.task['id']}"
    await assign(env, "prod2")
    await env.prod.post(f"{t}/comments", json={"body": "before"})
    assert len(await inbox(env.prod2)) == 1
    await add_account(env.app, "outsider", "artist")
    outsider = await client_for(env.app, "outsider")
    await hide(env)
    await env.admin.post(f"{t}/comments", json={"body": "@prod2 @outsider secret"})
    # Existing notifications about an entity that became hidden disappear as well.
    assert await inbox(env.prod2) == [] and await inbox(outsider) == []
    r = await env.prod2.get(f"/api/v1/notifications/watch/{env.p1}/{env.task['id']}")
    assert r.status_code == 404
    async with env.app.state.app_session_factory() as db:
        acc = await db.get(
            Account, uuid.UUID((await env.prod2.get("/api/v1/auth/me")).json()["account_id"])
        )
        assert not await notify.can_see(
            db,
            env.app.state.project_registry,
            acc,
            env.p1,
            task_id=uuid.UUID(env.task["id"]),
        )


async def test_document_note_notifies_without_a_copy_in_the_task_thread(env: Any) -> None:
    await assign(env, "prod2")
    url = f"{env.base}/files/{env.files['script.pdf']}/notes"
    body = {"kind": "note", "data": {"x": 0.1, "y": 0.1}, "text": "fix @art"}
    assert (await env.prod.post(url, json=body)).status_code == 201
    assert [k for k, _ in await inbox(env.prod2)] == ["comment"]
    thread = await env.prod.get(f"{env.base}/tasks/{env.task['id']}/comments")
    assert thread.json() == []
    await env.prod.post(url, json={**body, "visibility": "private"})
    assert len(await inbox(env.prod2)) == 1


async def test_guest_drawing_is_kept_and_can_be_marked_imported(env: Any) -> None:
    link = (await share(env)).json()
    internal = link["items"][0]
    # The owner sees which task and file each item comes from; guests never do.
    assert internal["task_id"] and internal["file_id"] == env.files["still.png"]
    assert internal["fps"] > 0
    c, g, _ = await guest(env, link["url"])
    view = (await c.get(g)).json()
    still = view["items"][0]
    assert not {"file_id", "task_id", "fps"} & set(still)
    stroke = {
        "id": "s1",
        "tool": "free",
        "color": "#e5484d",
        "size": 3.5,
        "unit": "image",
        "points": [[1, 2], [10, 12], [20, 4]],
    }
    r = await c.post(
        f"{g}/items/{still['id']}/comments", json={"body": "this edge", "drawing": [stroke]}
    )
    assert r.status_code == 201
    posted = r.json()
    assert posted["drawing"][0]["points"] == [[1, 2], [10, 12], [20, 4]]
    assert posted["imported"] is False
    # Bad strokes are refused (colour, empty points).
    bad = {**stroke, "color": "red"}
    r = await c.post(f"{g}/items/{still['id']}/comments", json={"body": "x", "drawing": [bad]})
    assert r.status_code == 422
    r = await c.post(
        f"{g}/items/{still['id']}/comments",
        json={"body": "x", "drawing": [{**stroke, "points": []}]},
    )
    assert r.status_code == 422
    # Only the link owner (or an admin) marks a comment as copied into the task.
    url = f"/api/v1/share/comments/{posted['id']}/imported"
    assert (await env.prod2.post(url)).status_code == 404
    assert (await c.post(url)).status_code == 401
    r = await env.prod.post(url)
    assert r.status_code == 200 and r.json()["imported"] is True
    listed = (await env.prod.get(f"/api/v1/share/links/{link['id']}/comments")).json()
    assert listed[0]["imported"] is True and listed[0]["drawing"][0]["id"] == "s1"


async def test_review_link_needs_a_name_before_anything(env: Any) -> None:
    link = (await share(env)).json()
    token = link["url"].rsplit("/", 1)[1]
    g = f"/api/v1/guest/{token}"
    c = AsyncClient(transport=ASGITransport(app=env.app), base_url="http://test")
    # Nothing is visible, nor can anything be posted, before entering with a name.
    assert (await c.get(g)).status_code in (401, 403)
    item = link["items"][0]["id"]
    assert (await c.get(f"{g}/items/{item}/view")).status_code in (401, 403)
    r = await c.post(f"{g}/items/{item}/comments", json={"body": "hi"})
    assert r.status_code in (401, 403)
    for name in ("", "   "):
        r = await c.post(
            f"{g}/enter", json={"password": GUEST_PW, "name": name, "email": "x@example.com"}
        )
        assert r.status_code == 422, name
    assert (await c.get(g)).status_code in (401, 403)
    # With a name, the guest sees the link and the name signs the comments.
    r = await c.post(
        f"{g}/enter", json={"password": GUEST_PW, "name": "  Ana   Ruiz ", "email": "a@example.com"}
    )
    assert r.status_code == 204
    assert (await c.get(g)).status_code == 200
    r = await c.post(f"{g}/items/{item}/comments", json={"body": "hi"})
    assert r.status_code == 201 and r.json()["author"] == "Ana Ruiz"
