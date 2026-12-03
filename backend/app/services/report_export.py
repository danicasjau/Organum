"""CSV / XLSX / PDF rendering of tables, and table parsing for imports."""

from __future__ import annotations

import asyncio
import csv
import io
import os
import re
import shutil
import tempfile
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from html import escape
from pathlib import Path
from typing import Any

import openpyxl
import pdfplumber

from app.core.errors import AppError
from app.services.xlsx_export import build_xlsx

Sheet = dict[str, Any]
MAX_ROWS = 20_000


def _cell(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, bool):
        return "Yes" if v else "No"
    if isinstance(v, float):
        return f"{v:.2f}"
    if isinstance(v, list):
        return ", ".join(map(str, v))
    return str(v)


def csv_bytes(sheets: list[Sheet]) -> bytes:
    """All tables in one file, with a title line per table."""
    buf = io.StringIO()
    w = csv.writer(buf)

    def safe(v: Any) -> str:
        s = _cell(v)
        # Text that a spreadsheet would run as a formula is escaped; numbers are left alone.
        if s[:1] in "=+-@\t\r" and s and not isinstance(v, int | float):
            return "'" + s
        return s

    for n, sheet in enumerate(sheets):
        if len(sheets) > 1:
            if n:
                w.writerow([])
            w.writerow([safe(sheet["name"])])
        cols = sheet["columns"]
        w.writerow([c["header"] for c in cols])
        for r in sheet["rows"]:
            w.writerow([safe(r.get(c["key"])) for c in cols])
    return buf.getvalue().encode("utf-8-sig")


def xlsx_bytes(title: str, sheets: list[Sheet]) -> bytes:
    return build_xlsx(title=title, sheets=sheets, styled=True).read()


_CSS = """
@page{size:A4 landscape;margin:12mm}*{box-sizing:border-box}
body{font:11px Inter,"Segoe UI",sans-serif;color:#0f172a;margin:0}
header{background:#1e293b;color:#f8fafc;padding:10px 14px;border-radius:3px}
header b{color:#a78bfa;letter-spacing:.08em;margin-right:12px}
h2{font-size:13px;margin:16px 0 6px;border-left:3px solid #7c3aed;padding-left:6px}
h2{break-after:avoid}
table{border-collapse:collapse;width:100%}thead{display:table-header-group}
th{background:#334155;color:#f8fafc;text-align:left;font-weight:600}
th,td{border:1px solid #cbd5e1;padding:3px 6px;overflow-wrap:anywhere}
tr{break-inside:avoid}tbody tr:nth-child(even){background:#f1f5f9}
.n{text-align:right;font-variant-numeric:tabular-nums}.empty{color:#64748b}
"""


def html_report(title: str, sheets: list[Sheet]) -> str:
    parts = [
        "<!doctype html><meta charset=utf-8>"
        '<meta http-equiv="Content-Security-Policy" '
        "content=\"default-src 'none'; style-src 'unsafe-inline'\">"
        f"<title>{escape(title)}</title><style>{_CSS}</style>"
        f"<header><b>ORGANUM</b>{escape(title)}</header>"
    ]
    for s in sheets:
        parts.append(f"<h2>{escape(str(s['name']))}</h2>")
        if not s["rows"]:
            parts.append("<p class=empty>No data</p>")
            continue
        # Wide tables (cashflow) continue below, repeating the first column.
        cols = s["columns"]
        head, rest = cols[:1], cols[1:]
        for i in range(0, max(1, len(rest)), 12):
            chunk = head + rest[i : i + 12]
            parts.append("<table><thead><tr>")
            parts += [f"<th>{escape(c['header'])}</th>" for c in chunk]
            parts.append("</tr></thead><tbody>")
            for r in s["rows"]:
                parts.append("<tr>")
                for c in chunk:
                    cls = " class=n" if c.get("kind") == "number" else ""
                    parts.append(f"<td{cls}>{escape(_cell(r.get(c['key'])))}</td>")
                parts.append("</tr>")
            parts.append("</tbody></table><br>")
    return "".join(parts)


def find_browser(configured: str | None) -> str | None:
    if configured:
        return configured if Path(configured).is_file() else None
    for name in ("chromium", "chromium-browser", "google-chrome", "msedge", "chrome"):
        if found := shutil.which(name):
            return found
    roots = [os.environ.get(k) for k in ("PROGRAMFILES", "PROGRAMFILES(X86)", "LOCALAPPDATA")]
    for root in filter(None, roots):
        for rel in (
            r"Microsoft\Edge\Application\msedge.exe",
            r"Google\Chrome\Application\chrome.exe",
        ):
            p = Path(root) / rel
            if p.is_file():
                return str(p)
    return None


async def pdf_bytes(html: str, browser: str | None) -> bytes:
    exe = find_browser(browser)
    if exe is None:
        raise AppError(
            "pdf_unavailable",
            "PDF export needs Chrome, Chromium or Edge (or set ORGANUM_CHROMIUM_PATH)",
            status_code=503,
        )

    def run() -> bytes:
        import subprocess

        with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as tmp:
            src, out = Path(tmp) / "r.html", Path(tmp) / "r.pdf"
            src.write_text(html, encoding="utf-8")
            args = [
                exe,
                "--headless",
                "--disable-gpu",
                "--no-first-run",
                "--disable-extensions",
                f"--user-data-dir={Path(tmp) / 'profile'}",
                "--no-pdf-header-footer",
                f"--print-to-pdf={out}",
                src.as_uri(),
            ]
            try:
                subprocess.run(args, timeout=60, capture_output=True, check=False)
            except (OSError, subprocess.TimeoutExpired) as exc:
                raise AppError("pdf_failed", "PDF rendering failed", status_code=503) from exc
            if not out.is_file():
                raise AppError("pdf_failed", "PDF rendering failed", status_code=503)
            return out.read_bytes()

    return await asyncio.to_thread(run)


MIME = {
    "csv": "text/csv; charset=utf-8",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pdf": "application/pdf",
}


async def render(fmt: str, title: str, sheets: list[Sheet], browser: str | None) -> bytes:
    if fmt == "csv":
        return csv_bytes(sheets)
    if fmt == "xlsx":
        return await asyncio.to_thread(xlsx_bytes, title, sheets)
    return await pdf_bytes(html_report(title, sheets), browser)


# --- import ---------------------------------------------------------------------------------


def parse_table(name: str, raw: bytes) -> tuple[list[str], list[list[str]]]:
    """Header and text rows of a CSV, XLSX or PDF table."""
    ext = name.rsplit(".", 1)[-1].lower()
    try:
        if ext == "csv":
            rows = _csv_rows(raw)
        elif ext in ("xlsx", "xlsm"):
            rows = _xlsx_rows(raw)
        elif ext == "pdf":
            rows = _pdf_rows(raw)
        else:
            raise AppError("unsupported", "Upload a CSV, XLSX or PDF file", status_code=400)
    except AppError:
        raise
    except Exception as exc:
        raise AppError("unreadable", f"Could not read this {ext} file", status_code=400) from exc
    rows = [r for r in rows if any(c.strip() for c in r)]
    if not rows:
        raise AppError("empty", "No table was found in this file", status_code=400)
    width = max(map(len, rows))
    rows = [r + [""] * (width - len(r)) for r in rows]
    head = [c.strip() or f"Column {i + 1}" for i, c in enumerate(rows[0])]
    return head, rows[1 : MAX_ROWS + 1]


def _csv_rows(raw: bytes) -> list[list[str]]:
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")
    first = text.split("\n", 1)[0]
    delim = max(",;\t", key=first.count)
    return [list(r) for r in csv.reader(io.StringIO(text), delimiter=delim)]


def _xlsx_rows(raw: bytes) -> list[list[str]]:
    wb = openpyxl.load_workbook(io.BytesIO(raw), read_only=True, data_only=True)
    out: list[list[str]] = []
    for row in wb.worksheets[0].iter_rows(max_row=MAX_ROWS + 1, max_col=100, values_only=True):
        cells = []
        for v in row:
            if isinstance(v, datetime | date):
                cells.append(v.strftime("%Y-%m-%d"))
            else:
                cells.append("" if v is None else str(v))
        out.append(cells)
    return out


def _pdf_rows(raw: bytes) -> list[list[str]]:
    out: list[list[str]] = []
    with pdfplumber.open(io.BytesIO(raw)) as pdf:
        for page in pdf.pages[:200]:
            for table in page.extract_tables():
                rows = [[(c or "").replace("\n", " ") for c in r] for r in table]
                # A table continued on the next page repeats its header.
                out += rows[1:] if out and rows and rows[0] == out[0] else rows
    return out


def parse_amount(text: str) -> Decimal | None:
    """1.234,56 / 1,234.56 / 1234,5 / (200) / 1 200 EUR."""
    s = re.sub(r"[^\d,.\-()]", "", text.strip())
    if not s:
        return None
    negative = s.startswith("-") or (s.startswith("(") and s.endswith(")"))
    s = re.sub(r"[()\-]", "", s)
    if "," in s and "." in s:
        dec = max(s.rfind(","), s.rfind("."))
        s = re.sub(r"[.,]", "", s[:dec]) + "." + s[dec + 1 :]
    else:
        sep = "," if "," in s else "."
        head, _, tail = s.rpartition(sep)
        # "1.234" and "1.234.567" group thousands; "12,5" and "12.50" are decimals.
        if sep in s and (s.count(sep) > 1 or (len(tail) == 3 and head not in ("", "0"))):
            s = s.replace(sep, "")
        else:
            s = s.replace(sep, ".")
    try:
        v = Decimal(s)
    except InvalidOperation:
        return None
    return -v if negative else v


def parse_date(text: str) -> date | None:
    s = text.strip()[:10]
    for f in ("%Y-%m-%d", "%d/%m/%Y", "%d-%m-%Y", "%d.%m.%Y", "%Y/%m/%d"):
        try:
            return datetime.strptime(s, f).date()
        except ValueError:
            continue
    return None
