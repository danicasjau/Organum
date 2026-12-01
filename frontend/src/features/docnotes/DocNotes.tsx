import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type PointerEvent } from 'react';
import { Badge, Button, Checkbox, Text, TextArea, TextField, useToast } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { errorText, v04, type DocNote } from '../../lib/api/v04';
import { useAuthStore } from '../auth/authStore';
import { useProjectStore } from '../project/projectStore';
import '../project/project.css';
import './docnotes.css';

export const NOTE_COLORS = ['#facc15', '#4ade80', '#60a5fa', '#f472b6', '#fb923c'];
export type DocTool = 'select' | 'highlight' | 'draw' | 'note';

export function useDocNotes(fileId: string) {
  const project = useProjectStore((s) => s.activeProjectUuid) ?? '';
  const isClient = useAuthStore((s) => s.auth?.user.role_name === 'client');
  const toast = useToast();
  const queryClient = useQueryClient();
  const key = ['doc-notes', project, fileId];
  const { data: notes = [] } = useQuery({
    queryKey: key,
    queryFn: () => v04.notes(project, fileId),
    enabled: Boolean(project) && !isClient,
  });
  const run = async (job: () => Promise<unknown>) => {
    try {
      await job();
      return true;
    } catch (e) {
      toast.push('danger', errorText(e));
      return false;
    } finally {
      await queryClient.invalidateQueries({ queryKey: key });
    }
  };
  return { project, notes, run, enabled: !isClient };
}

function SwatchButton({ color, selected, onClick }: { color: string; selected: boolean; onClick: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  useCssVarRef(ref, '--swatch-color', color);
  return (
    <button
      ref={ref}
      type="button"
      className="org-swatch"
      aria-label={`Color ${color}`}
      aria-pressed={selected}
      data-selected={selected ? 'true' : undefined}
      onClick={onClick}
    />
  );
}

export function NoteColors({ value, onChange }: { value: string; onChange: (c: string) => void }) {
  return (
    <span className="org-xpage__bar" role="group" aria-label="Annotation color">
      {NOTE_COLORS.map((c) => (
        <SwatchButton key={c} color={c} selected={c === value} onClick={() => onChange(c)} />
      ))}
    </span>
  );
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Selected text as page fractions (origin top-left), one box per line. */
export function selectionRects(layer: DOMRect, rects: ReadonlyArray<DOMRect>): Box[] {
  return rects
    .filter((r) => r.width > 1 && r.height > 1)
    .filter((r) => r.right > layer.left && r.left < layer.right && r.bottom > layer.top && r.top < layer.bottom)
    .map((r) => ({
      x: (r.left - layer.left) / layer.width,
      y: (r.top - layer.top) / layer.height,
      w: r.width / layer.width,
      h: r.height / layer.height,
    }));
}

/** Highlights, drawings and notes over one PDF page. */
export function NoteLayer({
  notes,
  page,
  tool,
  color,
  selected,
  onSelect,
  onDraw,
  onPlace,
}: {
  notes: ReadonlyArray<DocNote>;
  page: number;
  tool: DocTool;
  color: string;
  selected: string | null;
  onSelect: (id: string) => void;
  onDraw: (stroke: [number, number][]) => void;
  onPlace: (x: number, y: number) => void;
}) {
  const [stroke, setStroke] = useState<[number, number][]>([]);
  const at = (e: PointerEvent<SVGSVGElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [(e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height];
  };
  const path = (pts: ReadonlyArray<readonly [number, number]>) =>
    pts.map(([x, y], i) => `${i ? 'L' : 'M'}${x} ${y}`).join('');
  const finish = () => {
    if (stroke.length > 1) onDraw(stroke);
    setStroke([]);
  };
  return (
    <svg
      className="org-doclayer"
      data-tool={tool}
      viewBox="0 0 1 1"
      preserveAspectRatio="none"
      onPointerDown={(e) => {
        if (tool === 'note') onPlace(...at(e));
        if (tool !== 'draw') return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setStroke([at(e)]);
      }}
      onPointerMove={(e) => {
        if (stroke.length && stroke.length < 2000) setStroke([...stroke, at(e)]);
      }}
      onPointerUp={finish}
      onPointerCancel={() => setStroke([])}
    >
      {notes
        .filter((n) => n.page === page && !n.resolved)
        .map((n) => (
          <g
            key={n.id}
            className="org-doclayer__note"
            data-kind={n.kind}
            data-selected={n.id === selected ? 'true' : undefined}
            onClick={() => onSelect(n.id)}
          >
            {n.data.rects?.map((r, i) => (
              <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={n.color} />
            ))}
            {n.data.strokes?.map((s, i) => (
              <path key={i} d={path(s)} stroke={n.color} />
            ))}
            {n.kind === 'note' && n.data.x !== undefined && n.data.y !== undefined && (
              <rect x={n.data.x} y={n.data.y} width={0.025} height={0.018} fill={n.color} />
            )}
          </g>
        ))}
      {stroke.length > 1 && <path className="org-doclayer__live" d={path(stroke)} stroke={color} />}
    </svg>
  );
}

function Thread({
  note,
  replies,
  fileId,
  project,
  run,
}: {
  note: DocNote;
  replies: ReadonlyArray<DocNote>;
  fileId: string;
  project: string;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
}) {
  const [reply, setReply] = useState('');
  const [text, setText] = useState(note.text);
  return (
    <>
      {note.mine ? (
        <div className="org-xpage__bar">
          <TextArea
            aria-label="Note text"
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
          {text !== note.text && (
            <Button
              size="sm"
              variant="primary"
              onClick={() => void run(() => v04.patchNote(project, fileId, note.id, { text }))}
            >
              Save
            </Button>
          )}
        </div>
      ) : (
        <Text>{note.text}</Text>
      )}
      {replies.map((r) => (
        <div key={r.id}>
          <strong>{r.author}</strong> <Text>{r.text}</Text>
        </div>
      ))}
      <div className="org-xpage__bar">
        <TextField
          aria-label="Reply"
          placeholder="Reply"
          value={reply}
          onChange={(e) => setReply(e.target.value)}
        />
        <Button
          size="sm"
          disabled={!reply.trim()}
          onClick={() =>
            void run(() =>
              v04.addNote(project, fileId, { kind: 'reply', parent_id: note.id, text: reply }),
            ).then((ok) => ok && setReply(''))
          }
        >
          Send
        </Button>
        <Checkbox
          label="Resolved"
          checked={note.resolved}
          onChange={(resolved) =>
            void run(() => v04.patchNote(project, fileId, note.id, { resolved }))
          }
        />
        {note.mine && (
          <>
            <Checkbox
              label="Private"
              checked={note.visibility === 'private'}
              onChange={(on) =>
                void run(() =>
                  v04.patchNote(project, fileId, note.id, { visibility: on ? 'private' : 'project' }),
                )
              }
            />
            <Button
              size="sm"
              variant="danger"
              onClick={() => void run(() => v04.deleteNote(project, fileId, note.id))}
            >
              Delete
            </Button>
          </>
        )}
      </div>
    </>
  );
}

export function NotesPanel({
  fileId,
  project,
  notes,
  selected,
  where,
  run,
  onSelect,
}: {
  fileId: string;
  project: string;
  notes: ReadonlyArray<DocNote>;
  selected: string | null;
  where: (n: DocNote) => string;
  run: (job: () => Promise<unknown>) => Promise<boolean>;
  onSelect: (n: DocNote) => void;
}) {
  const roots = notes.filter((n) => !n.parent_id);
  const guest = useQuery({
    queryKey: ['doc-notes', 'guest', project, fileId],
    queryFn: () => v04.fileGuestComments(project, fileId),
    enabled: Boolean(project),
  }).data;
  return (
    <aside className="org-docpanel" aria-label="Annotations">
      {roots.length === 0 && <Text variant="muted">No annotations.</Text>}
      {roots.map((n) => (
        <div key={n.id} className="org-xbox" data-selected={n.id === selected ? 'true' : undefined}>
          <button type="button" className="org-xlist__row" onClick={() => onSelect(n)}>
            <strong>{n.author}</strong>
            <Text variant="muted">
              {where(n)} · {new Date(n.created_at).toLocaleString()}
            </Text>
            {n.resolved && <Badge tone="success">Resolved</Badge>}
            {n.visibility === 'private' && <Badge tone="neutral">Private</Badge>}
          </button>
          {n.data.quote && <Text variant="muted">“{n.data.quote.slice(0, 120)}”</Text>}
          {n.id === selected ? (
            <Thread
              key={n.text}
              note={n}
              replies={notes.filter((r) => r.parent_id === n.id)}
              fileId={fileId}
              project={project}
              run={run}
            />
          ) : (
            <Text>{n.text}</Text>
          )}
        </div>
      ))}
      {guest?.map((c) => (
        <div key={c.id} className="org-xbox">
          <div className="org-xpage__bar">
            <strong>{c.author}</strong>
            <Badge tone="info">Guest</Badge>
            {c.page !== null && <Text variant="muted">page {c.page}</Text>}
          </div>
          <Text>{c.body}</Text>
        </div>
      ))}
    </aside>
  );
}
