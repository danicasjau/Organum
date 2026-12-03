import { useQuery } from '@tanstack/react-query';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { Banner, Button, Checkbox, Spinner, Text, ViewSwitcher } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { errorText, v04, type DocNote } from '../../lib/api/v04';
import { NoteColors, useDocNotes } from './DocNotes';
import { useDocNoteStore } from './docNoteStore';
import './docnotes.css';

export function columnName(i: number): string {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) {
    s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  }
  return s;
}

const Cell = memo(function Cell({
  text,
  color,
  picked,
  onPick,
  row,
  col,
}: {
  text: string;
  color: string | undefined;
  picked: boolean;
  onPick: (row: number, col: number) => void;
  row: number;
  col: number;
}) {
  const ref = useRef<HTMLTableCellElement>(null);
  useCssVarRef(ref, '--note', color);
  return (
    <td
      ref={ref}
      title={text}
      data-note={color ? 'true' : undefined}
      data-picked={picked ? 'true' : undefined}
      aria-selected={picked}
      onClick={() => onPick(row, col)}
    >
      {text}
    </td>
  );
});

const PAGE = 200;

/** Read-only spreadsheet with cell highlights and comments. */
export function SheetViewer({ fileId }: { fileId: string }) {
  const { project, notes, run, enabled } = useDocNotes(fileId);
  const open = useDocNoteStore((s) => s.open);
  const set = useDocNoteStore((s) => s.set);
  const cell = useDocNoteStore((s) => s.cell);
  const color = useDocNoteStore((s) => s.color);
  const priv = useDocNoteStore((s) => s.isPrivate);
  const sheet = useDocNoteStore((s) => s.page) - 1;
  useEffect(() => open(fileId), [open, fileId]);
  const { data, error } = useQuery({
    queryKey: ['sheets', project, fileId],
    queryFn: () => v04.sheets(project, fileId),
    enabled: Boolean(project),
  });
  const [first, setFirst] = useState(0);
  const pick = useCallback((r: number, c: number) => set({ cell: [r, c] }), [set]);
  // A note chosen in the panel may be on another block of rows.
  const row = cell?.[0];
  useEffect(() => {
    if (row !== undefined) setFirst(Math.floor(row / PAGE) * PAGE);
  }, [row]);
  if (error) return <Banner severity="danger">{errorText(error)}</Banner>;
  if (!data) return <Spinner label="Reading spreadsheet" />;
  const current = data[sheet];
  if (!current) return <Banner severity="info">This spreadsheet is empty.</Banner>;
  const width = Math.max(1, ...current.rows.map((r) => r.length));
  const byCell = new Map<string, DocNote>();
  for (const n of notes) {
    if (n.kind === 'cell' && n.page === sheet + 1 && !n.resolved) {
      byCell.set(`${n.data.row}:${n.data.col}`, n);
    }
  }
  const value = cell ? (current.rows[cell[0]]?.[cell[1]] ?? '') : '';
  return (
    <div className="org-pdf">
      <div className="org-pdf__bar">
        {enabled && (
          <>
            <NoteColors value={color} onChange={(c) => set({ color: c })} />
            <Text size="sm" variant="mono">
              {cell ? `${columnName(cell[1])}${cell[0] + 1}: ${value.slice(0, 40)}` : 'Pick a cell'}
            </Text>
            <Checkbox label="Private" checked={priv} onChange={(on) => set({ isPrivate: on })} />
            <Button
              size="sm"
              variant="primary"
              disabled={!cell}
              onClick={() =>
                cell &&
                void run(() =>
                  v04.addNote(project, fileId, {
                    kind: 'cell',
                    page: sheet + 1,
                    data: { row: cell[0], col: cell[1] },
                    color,
                    visibility: priv ? 'private' : 'project',
                  }),
                )
              }
            >
              Highlight cell
            </Button>
            <a className="org-btn" data-size="sm" href={v04.annotatedXlsxUrl(project, fileId)} download>
              Download annotated Excel
            </a>
          </>
        )}
        {current.truncated && <Text size="sm">Only the first rows are shown.</Text>}
      </div>
      <div className="org-docview">
        <div className="org-xsheet">
          <table>
            <thead>
              <tr>
                <th />
                {Array.from({ length: width }, (_, c) => (
                  <th key={c}>{columnName(c)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {current.rows.slice(first, first + PAGE).map((r, i) => {
                const row = first + i;
                return (
                  <tr key={row}>
                    <th scope="row">{row + 1}</th>
                    {Array.from({ length: width }, (_, c) => (
                      <Cell
                        key={c}
                        row={row}
                        col={c}
                        text={r[c] ?? ''}
                        color={byCell.get(`${row}:${c}`)?.color}
                        picked={cell?.[0] === row && cell[1] === c}
                        onPick={pick}
                      />
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
      <div className="org-pagestrip" role="group" aria-label="Sheets and rows">
        {data.length > 1 && (
          <ViewSwitcher
            ariaLabel="Sheet"
            items={data.map((s, i) => ({ id: String(i), label: s.name }))}
            activeId={String(sheet)}
            onChange={(id) => {
              set({ page: Number(id) + 1, cell: null });
              setFirst(0);
            }}
          />
        )}
        {current.rows.length > PAGE && (
          <>
            <Button size="sm" disabled={first === 0} onClick={() => setFirst(Math.max(0, first - PAGE))}>
              Previous rows
            </Button>
            <Text size="sm">
              {first + 1}–{Math.min(first + PAGE, current.rows.length)} of {current.rows.length}
            </Text>
            <Button
              size="sm"
              disabled={first + PAGE >= current.rows.length}
              onClick={() => setFirst(first + PAGE)}
            >
              Next rows
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
