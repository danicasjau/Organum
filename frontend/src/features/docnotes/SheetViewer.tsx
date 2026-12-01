import { useQuery } from '@tanstack/react-query';
import { memo, useRef, useState } from 'react';
import { Banner, Button, Checkbox, Spinner, Text, TextField, ViewSwitcher } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { errorText, v04, type DocNote } from '../../lib/api/v04';
import { NOTE_COLORS, NoteColors, NotesPanel, useDocNotes } from './DocNotes';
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
  const { data, error } = useQuery({
    queryKey: ['sheets', project, fileId],
    queryFn: () => v04.sheets(project, fileId),
    enabled: Boolean(project),
  });
  const [sheet, setSheet] = useState(0);
  const [first, setFirst] = useState(0);
  const [cell, setCell] = useState<[number, number] | null>(null);
  const [color, setColor] = useState(NOTE_COLORS[0] ?? '#facc15');
  const [text, setText] = useState('');
  const [priv, setPriv] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const pick = useRef((r: number, c: number) => setCell([r, c])).current;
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
  const where = (n: DocNote) =>
    `${data[n.page - 1]?.name ?? ''} ${columnName(n.data.col ?? 0)}${(n.data.row ?? 0) + 1}`;
  const value = cell ? (current.rows[cell[0]]?.[cell[1]] ?? '') : '';
  return (
    <div className="org-pdf">
      <div className="org-pdf__bar">
        {data.length > 1 && (
          <ViewSwitcher
            ariaLabel="Sheet"
            items={data.map((s, i) => ({ id: String(i), label: s.name }))}
            activeId={String(sheet)}
            onChange={(id) => {
              setSheet(Number(id));
              setFirst(0);
              setCell(null);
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
        {enabled && (
          <>
            <NoteColors value={color} onChange={setColor} />
            <Text size="sm" variant="mono">
              {cell ? `${columnName(cell[1])}${cell[0] + 1}: ${value.slice(0, 40)}` : 'Pick a cell'}
            </Text>
            <TextField
              aria-label="Cell comment"
              placeholder="Comment (optional)"
              value={text}
              onChange={(e) => setText(e.target.value)}
            />
            <Checkbox label="Private" checked={priv} onChange={setPriv} />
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
                    text,
                    visibility: priv ? 'private' : 'project',
                  }),
                ).then((ok) => ok && setText(''))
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
        {enabled && (
          <NotesPanel
            fileId={fileId}
            project={project}
            notes={notes}
            selected={selected}
            where={where}
            run={run}
            onSelect={(n) => {
              setSelected(n.id);
              setSheet(n.page - 1);
              setFirst(Math.floor((n.data.row ?? 0) / PAGE) * PAGE);
              setCell([n.data.row ?? 0, n.data.col ?? 0]);
            }}
          />
        )}
      </div>
    </div>
  );
}
