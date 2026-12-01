"""Product version / task ZIP downloads and attachment headers on file content."""

from __future__ import annotations

import io
import zipfile
from pathlib import Path

from httpx import AsyncClient

from app.services.streaming import content_disposition
from tests.conftest import make_entity_product_dir, reconcile_files_map


def test_content_disposition_ascii_and_utf8() -> None:
    h = content_disposition("plató ñ.exr")
    assert h.startswith("attachment; ")
    assert 'filename="plat_ _.exr"' in h
    assert "filename*=UTF-8''plat%C3%B3%20%C3%B1.exr" in h


async def test_task_and_version_zip_download(
    test_app: tuple[object, AsyncClient, str, Path],
) -> None:
    _, admin, proj, prod_root = test_app
    base = f"/api/v1/projects/{proj}"
    ver_dir = make_entity_product_dir(prod_root, "zipper", "Modeling", "main", "v0001")
    (ver_dir / "notes.txt").write_text("hello organum", encoding="utf-8")
    (ver_dir / "sub").mkdir()
    (ver_dir / "sub" / "plate.0001.txt").write_text("frame", encoding="utf-8")
    await reconcile_files_map(admin, proj)
    tree = (await admin.get(f"{base}/entities")).json()["entities"]
    task = None
    for ent in tree:
        if ent["name"] != "zipper":
            continue
        for dept in ent["departments"]:
            for t in dept["tasks"]:
                if t.get("product") and t["product"]["versions"]:
                    task = t
    assert task is not None
    version = task["product"]["versions"][0]

    r = await admin.get(f"{base}/tasks/{task['id']}/product/versions/{version['id']}/download")
    assert r.status_code == 200, r.text
    assert r.headers["content-type"] == "application/zip"
    assert "attachment" in r.headers["content-disposition"]
    with zipfile.ZipFile(io.BytesIO(r.content)) as zf:
        names = zf.namelist()
    assert names and all(n.endswith(".txt") for n in names)
    assert any(n.endswith("sub/plate.0001.txt") for n in names)
    assert len({n.split("/")[0] for n in names}) == 1

    r2 = await admin.get(f"{base}/tasks/{task['id']}/download")
    assert r2.status_code == 200
    assert r2.headers["content-type"] == "application/zip"

    file_id = version["files"][0]["id"]
    inline = await admin.get(f"{base}/files/{file_id}/content")
    assert "content-disposition" not in inline.headers
    att = await admin.get(f"{base}/files/{file_id}/content?download=1")
    assert att.status_code == 200
    assert att.headers["content-disposition"].startswith("attachment;")

    missing = await admin.get(
        f"{base}/tasks/{task['id']}/product/versions/00000000-0000-0000-0000-000000000000/download"
    )
    assert missing.status_code == 404
