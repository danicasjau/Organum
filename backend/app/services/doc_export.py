"""Embed document annotations into a PDF or spreadsheet copy. The source file never changes.

PDF coordinates are stored as fractions of the page as displayed, with the origin at the top left.
"""

from __future__ import annotations

import csv
import io
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import openpyxl
from openpyxl.comments import Comment
from openpyxl.styles import PatternFill
from pypdf import PageObject, PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject,
    DecodedStreamObject,
    DictionaryObject,
    FloatObject,
    NameObject,
    NumberObject,
    TextStringObject,
)


@dataclass(frozen=True)
class Note:
    kind: str
    page: int
    data: dict[str, Any]
    color: str
    text: str
    author: str


def _rgb(color: str) -> tuple[float, float, float]:
    c = color.lstrip("#")
    return int(c[0:2], 16) / 255, int(c[2:4], 16) / 255, int(c[4:6], 16) / 255


def _mapper(page: PageObject) -> Callable[[float, float], tuple[float, float]]:
    """Displayed fractions to PDF user space, honouring the crop box and page rotation."""
    box = page.cropbox
    x0, y0, w, h = float(box.left), float(box.bottom), float(box.width), float(box.height)
    rot = int(page.rotation) % 360

    def to_pdf(u: float, v: float) -> tuple[float, float]:
        if rot == 90:
            u, v = v, 1 - u
        elif rot == 180:
            u, v = 1 - u, 1 - v
        elif rot == 270:
            u, v = 1 - v, u
        return x0 + u * w, y0 + (1 - v) * h

    return to_pdf


def _nums(values: Sequence[float]) -> ArrayObject:
    return ArrayObject([FloatObject(round(v, 3)) for v in values])


def _corners(
    rect: dict[str, float], m: Callable[[float, float], tuple[float, float]]
) -> tuple[float, float, float, float]:
    ax, ay = m(rect["x"], rect["y"])
    bx, by = m(rect["x"] + rect["w"], rect["y"] + rect["h"])
    return min(ax, bx), min(ay, by), max(ax, bx), max(ay, by)


def _annotation(
    note: Note, m: Callable[[float, float], tuple[float, float]]
) -> DictionaryObject | None:
    d = DictionaryObject(
        {
            NameObject("/Type"): NameObject("/Annot"),
            NameObject("/C"): _nums(_rgb(note.color)),
            NameObject("/T"): TextStringObject(note.author),
            NameObject("/Contents"): TextStringObject(note.text),
            NameObject("/F"): NumberObject(4),
        }
    )
    if note.kind == "highlight":
        boxes = [_corners(r, m) for r in note.data.get("rects", [])]
        if not boxes:
            return None
        quads = [q for a, b, c, e in boxes for q in (a, e, c, e, a, b, c, b)]
        d[NameObject("/Subtype")] = NameObject("/Highlight")
        d[NameObject("/QuadPoints")] = _nums(quads)
        d[NameObject("/CA")] = FloatObject(0.5)
        rect = [f(b[i] for b in boxes) for i, f in enumerate((min, min, max, max))]
        d[NameObject("/Rect")] = _nums(rect)
    elif note.kind == "draw":
        strokes = [[m(*p) for p in s] for s in note.data.get("strokes", []) if len(s) > 1]
        if not strokes:
            return None
        pts = [p for s in strokes for p in s]
        d[NameObject("/Subtype")] = NameObject("/Ink")
        d[NameObject("/InkList")] = ArrayObject([_nums([c for p in s for c in p]) for s in strokes])
        d[NameObject("/BS")] = DictionaryObject({NameObject("/W"): FloatObject(2)})
        xs, ys = [p[0] for p in pts], [p[1] for p in pts]
        d[NameObject("/Rect")] = _nums([min(xs) - 2, min(ys) - 2, max(xs) + 2, max(ys) + 2])
    elif note.kind == "note":
        x, y = m(note.data.get("x", 0), note.data.get("y", 0))
        d[NameObject("/Subtype")] = NameObject("/Text")
        d[NameObject("/Name")] = NameObject("/Comment")
        d[NameObject("/Rect")] = _nums([x, y - 20, x + 20, y])
    else:
        return None
    return d


def _ops(note: Note, m: Callable[[float, float], tuple[float, float]]) -> str:
    """Page content operators for the flattened export."""
    r, g, b = _rgb(note.color)
    out = ["q"]
    if note.kind == "highlight":
        out.append(f"/OrgMul gs {r:.3f} {g:.3f} {b:.3f} rg")
        for rect in note.data.get("rects", []):
            x0, y0, x1, y1 = _corners(rect, m)
            out.append(f"{x0:.2f} {y0:.2f} {x1 - x0:.2f} {y1 - y0:.2f} re f")
    elif note.kind == "draw":
        out.append(f"{r:.3f} {g:.3f} {b:.3f} RG 2 w 1 J 1 j")
        for s in note.data.get("strokes", []):
            pts = [m(*p) for p in s]
            if len(pts) > 1:
                out.append(f"{pts[0][0]:.2f} {pts[0][1]:.2f} m")
                out += [f"{x:.2f} {y:.2f} l" for x, y in pts[1:]]
                out.append("S")
    elif note.kind == "note":
        x, y = m(note.data.get("x", 0), note.data.get("y", 0))
        lines = [note.author, *_wrap(note.text, 40)][:12]
        h = 10 * len(lines) + 6
        out.append(f"{r:.3f} {g:.3f} {b:.3f} rg {x:.2f} {y - h:.2f} 190 {h} re f")
        out.append(f"0 0 0 rg BT /OrgF 8 Tf {x + 4:.2f} {y - 10:.2f} Td 10 TL")
        for line in lines:
            # Hex strings cannot break out of the content stream.
            hexed = line.encode("cp1252", errors="replace").hex()
            out.append(f"<{hexed}> Tj T*")
        out.append("ET")
    out.append("Q")
    return "\n".join(out)


def _wrap(text: str, width: int) -> list[str]:
    lines: list[str] = []
    for para in text.splitlines():
        line = ""
        for word in para.split():
            if line and len(line) + 1 + len(word) > width:
                lines.append(line)
                line = word
            else:
                line = f"{line} {word}".strip()
        lines.append(line)
    return lines


def _flatten(writer: PdfWriter, page: PageObject, ops: str) -> None:
    res = page.get("/Resources", DictionaryObject()).get_object()
    # Resources may be shared between pages or inherited: work on a copy.
    res = DictionaryObject(res)
    for key, name, value in (
        (
            "/ExtGState",
            "/OrgMul",
            DictionaryObject(
                {NameObject("/BM"): NameObject("/Multiply"), NameObject("/ca"): FloatObject(0.6)}
            ),
        ),
        (
            "/Font",
            "/OrgF",
            DictionaryObject(
                {
                    NameObject("/Type"): NameObject("/Font"),
                    NameObject("/Subtype"): NameObject("/Type1"),
                    NameObject("/BaseFont"): NameObject("/Helvetica"),
                    NameObject("/Encoding"): NameObject("/WinAnsiEncoding"),
                }
            ),
        ),
    ):
        table = DictionaryObject(res.get(key, DictionaryObject()).get_object())
        table[NameObject(name)] = writer._add_object(value)
        res[NameObject(key)] = table
    page[NameObject("/Resources")] = res

    def stream(text: str) -> Any:
        s = DecodedStreamObject()
        s.set_data(text.encode("ascii"))
        return writer._add_object(s)

    raw = page.get("/Contents")
    body: list[Any] = []
    if raw is not None:
        obj = raw.get_object()
        body = list(obj) if isinstance(obj, ArrayObject) else [page.raw_get("/Contents")]
    # The original content is isolated so that it cannot affect the overlay's coordinates.
    page[NameObject("/Contents")] = ArrayObject([stream("q\n"), *body, stream("\nQ\n" + ops)])


def annotate_pdf(path: Path, notes: Sequence[Note], flatten: bool) -> bytes:
    writer = PdfWriter(clone_from=PdfReader(str(path)))
    for n, page in enumerate(writer.pages, start=1):
        mine = [x for x in notes if x.page == n]
        if not mine:
            continue
        m = _mapper(page)
        if flatten:
            _flatten(writer, page, "\n".join(_ops(x, m) for x in mine))
            continue
        annots = ArrayObject(page.get("/Annots", ArrayObject()).get_object())
        for x in mine:
            a = _annotation(x, m)
            if a is not None:
                annots.append(writer._add_object(a))
        page[NameObject("/Annots")] = annots
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


# --- spreadsheets ----------------------------------------------------------------------------

MAX_ROWS, MAX_COLS = 5000, 200


def read_sheets(path: Path) -> list[dict[str, Any]]:
    if path.suffix.lower() == ".csv":
        rows = _read_csv(path)
        cut = [r[:MAX_COLS] for r in rows[:MAX_ROWS]]
        return [
            {"name": path.stem[:31] or "Sheet1", "rows": cut, "truncated": len(rows) > MAX_ROWS}
        ]
    wb = openpyxl.load_workbook(path, read_only=True, data_only=True)
    out = []
    for ws in wb.worksheets:
        data = [
            ["" if v is None else str(v) for v in row]
            for row in ws.iter_rows(max_row=MAX_ROWS, max_col=MAX_COLS, values_only=True)
        ]
        while data and not any(data[-1]):
            data.pop()
        out.append({"name": ws.title, "rows": data, "truncated": (ws.max_row or 0) > MAX_ROWS})
    wb.close()
    return out


def _read_csv(path: Path) -> list[list[str]]:
    raw = path.read_bytes()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("cp1252", errors="replace")
    first = text.split("\n", 1)[0]
    return list(csv.reader(io.StringIO(text), delimiter=max(",;\t", key=first.count)))


def annotate_sheet(path: Path, notes: Sequence[Note]) -> bytes:
    """XLSX copy with coloured cells and cell comments (CSV files are converted)."""
    if path.suffix.lower() == ".csv":
        wb = openpyxl.Workbook()
        ws = wb.active
        for r, row in enumerate(_read_csv(path), start=1):
            for c, v in enumerate(row, start=1):
                cell = ws.cell(r, c)
                cell.value = v
                cell.data_type = "s"  # a CSV cell starting with "=" stays text
        sheets = [ws]
    else:
        wb = openpyxl.load_workbook(path)
        sheets = wb.worksheets
    threads: dict[tuple[int, int, int], list[str]] = {}
    for n in notes:
        if n.kind != "cell" or not 1 <= n.page <= len(sheets):
            continue
        r, c = int(n.data.get("row", 0)) + 1, int(n.data.get("col", 0)) + 1
        cell = sheets[n.page - 1].cell(r, c)
        fill = "FF" + n.color.lstrip("#").upper()
        cell.fill = PatternFill("solid", start_color=fill, end_color=fill)
        if n.text:
            threads.setdefault((n.page, r, c), []).append(f"{n.author}: {n.text}")
    for (p, r, c), lines in threads.items():
        sheets[p - 1].cell(r, c).comment = Comment("\n".join(lines), "ORGANUM")
    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
