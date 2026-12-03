import { useRef, useState, type PointerEvent } from 'react';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { monthsBetween, type DragKind } from './costModel';

export interface GanttBar {
  id: string;
  label: string;
  /** First and last month touched (YYYY-MM-DD). */
  start: string;
  end: string;
  /** Markers move but cannot be resized. */
  marker?: boolean;
  tone: string;
  alert?: 'red' | 'yellow' | null;
  title?: string;
  draggable: boolean;
}

function Bar({
  bar,
  months,
  onDrag,
}: {
  bar: GanttBar;
  months: ReadonlyArray<string>;
  onDrag: (bar: GanttBar, kind: DragKind, months: number, done: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; kind: DragKind; last: number } | null>(null);
  const from = Math.max(0, months.indexOf(bar.start.slice(0, 7)));
  const endIdx = months.indexOf(bar.end.slice(0, 7));
  const to = endIdx < 0 ? months.length - 1 : endIdx;
  useCssVarRef(ref, '--from', from);
  useCssVarRef(ref, '--span', Math.max(1, to - from + 1));

  const shift = (e: PointerEvent) => {
    const d = drag.current;
    const track = ref.current?.parentElement;
    if (!d || !track) return 0;
    return Math.round((e.clientX - d.x) / (track.clientWidth / months.length));
  };
  const down = (e: PointerEvent<HTMLElement>, kind: DragKind) => {
    if (!bar.draggable) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, kind, last: 0 };
  };
  const move = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const n = shift(e);
    if (n !== d.last) {
      d.last = n;
      onDrag(bar, d.kind, n, false);
    }
  };
  const up = () => {
    const d = drag.current;
    drag.current = null;
    if (d) onDrag(bar, d.kind, d.last, true);
  };
  const handlers = { onPointerMove: move, onPointerUp: up, onPointerCancel: up };
  const canResize = bar.draggable && !bar.marker;
  return (
    <div
      ref={ref}
      className="org-mgantt__bar"
      data-marker={bar.marker ? 'true' : undefined}
      data-tone={bar.tone}
      data-alert={bar.alert ?? undefined}
      data-drag={bar.draggable ? 'true' : undefined}
      title={bar.title ?? bar.label}
      tabIndex={bar.draggable ? 0 : undefined}
      role={bar.draggable ? 'button' : undefined}
      aria-label={`${bar.label}, ${bar.start} to ${bar.end}`}
      onPointerDown={(e) => down(e, 'move')}
      onKeyDown={(e) => {
        const n = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
        if (!n || !bar.draggable) return;
        e.preventDefault();
        onDrag(bar, e.shiftKey && !bar.marker ? 'end' : 'move', n, true);
      }}
      {...handlers}
    >
      {canResize && (
        <span
          className="org-mgantt__grip"
          data-side="start"
          onPointerDown={(e) => down(e, 'start')}
          {...handlers}
        />
      )}
      {!bar.marker && <span className="org-mgantt__text">{bar.label}</span>}
      {canResize && (
        <span
          className="org-mgantt__grip"
          data-side="end"
          onPointerDown={(e) => down(e, 'end')}
          {...handlers}
        />
      )}
    </div>
  );
}

function Row({
  label,
  bars,
  months,
  onDrag,
}: {
  label: string;
  bars: ReadonlyArray<GanttBar>;
  months: ReadonlyArray<string>;
  onDrag: (bar: GanttBar, kind: DragKind, n: number, done: boolean) => void;
}) {
  return (
    <div className="org-mgantt__row">
      <div className="org-mgantt__label" title={label}>
        {label}
      </div>
      <div className="org-mgantt__track">
        {bars.map((b) => (
          <Bar key={b.id} bar={b} months={months} onDrag={onDrag} />
        ))}
      </div>
    </div>
  );
}

/** Month timeline with bars and markers; drag with the mouse or the arrow keys. */
export function MonthGantt({
  rows,
  months,
  footer = [],
  onDrag,
}: {
  rows: ReadonlyArray<{ id: string; label: string; bars: ReadonlyArray<GanttBar> }>;
  months: ReadonlyArray<string>;
  footer?: ReadonlyArray<{ label: string; values: ReadonlyArray<string> }>;
  onDrag: (bar: GanttBar, kind: DragKind, months: number, done: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // The scale must not move under the pointer while a bar is dragged.
  const [frozen, setFrozen] = useState<ReadonlyArray<string> | null>(null);
  const shown = frozen ?? months;
  useCssVarRef(ref, '--months', Math.max(1, shown.length));
  const handle = (bar: GanttBar, kind: DragKind, n: number, done: boolean) => {
    setFrozen(done ? null : (frozen ?? months));
    onDrag(bar, kind, n, done);
  };
  return (
    <div ref={ref} className="org-mgantt">
      <div className="org-mgantt__row org-mgantt__head">
        <div className="org-mgantt__label" />
        <div className="org-mgantt__cells">
          {shown.map((m) => (
            <span key={m}>{m}</span>
          ))}
        </div>
      </div>
      {rows.map((r) => (
        <Row key={r.id} label={r.label} bars={r.bars} months={shown} onDrag={handle} />
      ))}
      {footer.map((f) => (
        <div key={f.label} className="org-mgantt__row org-mgantt__foot">
          <div className="org-mgantt__label">{f.label}</div>
          <div className="org-mgantt__cells">
            {f.values.map((v, i) => (
              <span key={i}>{v}</span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/** Months covering every date, with one spare month on each side. */
export function paddedMonths(dates: ReadonlyArray<string>): string[] {
  const sorted = dates.filter(Boolean).slice().sort();
  const first = sorted[0] ?? new Date().toISOString().slice(0, 10);
  const last = sorted[sorted.length - 1] ?? first;
  const shiftMonth = (d: string, n: number) => {
    const x = new Date(Date.UTC(Number(d.slice(0, 4)), Number(d.slice(5, 7)) - 1 + n, 1));
    return x.toISOString().slice(0, 10);
  };
  return monthsBetween(shiftMonth(first, -1), shiftMonth(last, 1));
}
