import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Button, Icon } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { WEEKDAYS, dayHours, toMinutes, type Day, type Interval } from './workHoursModel';

const DAY_MIN = 24 * 60;
const SNAP = 15;

export function fromMinutes(m: number): string {
  const c = Math.max(0, Math.min(DAY_MIN, Math.round(m)));
  return `${String(Math.floor(c / 60)).padStart(2, '0')}:${String(c % 60).padStart(2, '0')}`;
}

const snap = (m: number) => Math.max(0, Math.min(DAY_MIN, Math.round(m / SNAP) * SNAP));

type DragMode = 'create' | 'move' | 'start' | 'end';
interface DragState {
  weekday: number;
  index: number;
  mode: DragMode;
  originMin: number;
  start0: number;
  end0: number;
}

export interface SelectedInterval {
  weekday: number;
  index: number;
}

function Block({
  iv,
  label,
  selected,
  editable,
  onPointerDown,
  onRemove,
}: {
  iv: Interval;
  label: string;
  selected: boolean;
  editable: boolean;
  onPointerDown: (e: ReactPointerEvent<HTMLDivElement>, mode: DragMode) => void;
  onRemove: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const s = toMinutes(iv.start) ?? 0;
  const e = toMinutes(iv.end) ?? s;
  useCssVarRef(ref, '--wk-s', (s / DAY_MIN).toFixed(5));
  useCssVarRef(ref, '--wk-e', (Math.max(e, s) / DAY_MIN).toFixed(5));
  return (
    <div
      ref={ref}
      className="org-wk__block"
      data-selected={selected ? 'true' : undefined}
      data-editable={editable ? 'true' : undefined}
      title={`${label} ${iv.start}–${iv.end}`}
      onPointerDown={(ev) => onPointerDown(ev, 'move')}
      onDoubleClick={() => editable && onRemove()}
    >
      {editable && (
        <span
          className="org-wk__handle"
          data-edge="start"
          onPointerDown={(ev) => {
            ev.stopPropagation();
            onPointerDown(ev as unknown as ReactPointerEvent<HTMLDivElement>, 'start');
          }}
        />
      )}
      <span className="org-wk__block-label">
        {iv.start}–{iv.end}
      </span>
      {editable && (
        <span
          className="org-wk__handle"
          data-edge="end"
          onPointerDown={(ev) => {
            ev.stopPropagation();
            onPointerDown(ev as unknown as ReactPointerEvent<HTMLDivElement>, 'end');
          }}
        />
      )}
    </div>
  );
}

/**
 * Week calendar for working hours: days as columns, 24 equal hour rows, the
 * working intervals drawn as highlighted blocks. Drag on an empty slot to add
 * hours, drag a block to move it, drag its top/bottom edge to resize it,
 * double-click to remove. Times snap to 15 minutes. The row height can be
 * made bigger or smaller.
 */
export function WorkWeekCalendar({
  week,
  editable,
  onChangeDay,
  selected,
  onSelect,
}: {
  week: ReadonlyArray<Day>;
  editable: boolean;
  onChangeDay: (weekday: number, next: Day) => void;
  selected: SelectedInterval | null;
  onSelect: (sel: SelectedInterval | null) => void;
}) {
  const rootRef = useRef<HTMLDivElement>(null);
  const [rowScale, setRowScale] = useState(() => {
    try {
      const v = Number(localStorage.getItem('organum.workHoursRowScale'));
      return v >= 0.5 && v <= 3 ? v : 0.75;
    } catch {
      return 1;
    }
  });
  useCssVarRef(rootRef, '--wk-row-scale', rowScale);
  const dragRef = useRef<DragState | null>(null);

  const setScale = (v: number) => {
    const next = Math.max(0.5, Math.min(3, Math.round(v * 100) / 100));
    setRowScale(next);
    try {
      localStorage.setItem('organum.workHoursRowScale', String(next));
    } catch {
      // ignore storage access issues
    }
  };

  const minutesAt = (col: HTMLElement, clientY: number) => {
    const r = col.getBoundingClientRect();
    return ((clientY - r.top) / Math.max(1, r.height)) * DAY_MIN;
  };

  const beginDrag = (
    e: ReactPointerEvent<HTMLElement>,
    day: Day,
    index: number,
    mode: DragMode,
  ) => {
    if (e.button !== 0) return;
    onSelect(index >= 0 ? { weekday: day.weekday, index } : null);
    if (!editable) return;
    const col = (e.currentTarget as HTMLElement).closest<HTMLElement>('.org-wk__col');
    if (!col) return;
    e.preventDefault();
    col.setPointerCapture(e.pointerId);
    const at = snap(minutesAt(col, e.clientY));
    if (mode === 'create') {
      const next = {
        ...day,
        intervals: [...day.intervals, { start: fromMinutes(at), end: fromMinutes(at + SNAP) }],
      };
      onChangeDay(day.weekday, next);
      const idx = next.intervals.length - 1;
      onSelect({ weekday: day.weekday, index: idx });
      dragRef.current = {
        weekday: day.weekday,
        index: idx,
        mode: 'end',
        originMin: at,
        start0: at,
        end0: at + SNAP,
      };
      return;
    }
    const iv = day.intervals[index]!;
    dragRef.current = {
      weekday: day.weekday,
      index,
      mode,
      originMin: minutesAt(col, e.clientY),
      start0: toMinutes(iv.start) ?? 0,
      end0: toMinutes(iv.end) ?? 0,
    };
  };

  const onColMove = (e: ReactPointerEvent<HTMLDivElement>, day: Day) => {
    const d = dragRef.current;
    if (!d || d.weekday !== day.weekday) return;
    const m = minutesAt(e.currentTarget, e.clientY);
    let s = d.start0;
    let en = d.end0;
    if (d.mode === 'move') {
      const len = d.end0 - d.start0;
      s = snap(Math.max(0, Math.min(DAY_MIN - len, d.start0 + (m - d.originMin))));
      en = s + len;
    } else if (d.mode === 'start') {
      s = Math.min(snap(m), d.end0 - SNAP);
    } else {
      en = Math.max(snap(m), d.start0 + SNAP);
    }
    const cur = day.intervals[d.index];
    if (!cur || (cur.start === fromMinutes(s) && cur.end === fromMinutes(en))) return;
    onChangeDay(day.weekday, {
      ...day,
      intervals: day.intervals.map((iv, k) =>
        k === d.index ? { start: fromMinutes(s), end: fromMinutes(en) } : iv,
      ),
    });
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId))
      e.currentTarget.releasePointerCapture(e.pointerId);
  };

  return (
    <div ref={rootRef} className="org-wk" data-ui="work-week-calendar">
      <div className="org-wk__toolbar">
        <span className="org-wk__hint">
          {editable
            ? 'Drag on a day to add hours · drag a block to move · drag its edges to resize · double-click to remove'
            : 'Working hours'}
        </span>
        <div className="org-wk__zoom" role="group" aria-label="Calendar size">
          <Button
            size="sm"
            variant="icon"
            aria-label="Smaller rows"
            title="Smaller"
            onClick={() => setScale(rowScale - 0.25)}
          >
            <Icon name="minus" size="sm" />
          </Button>
          <span className="org-wk__zoom-val">{Math.round(rowScale * 100)}%</span>
          <Button
            size="sm"
            variant="icon"
            aria-label="Bigger rows"
            title="Bigger"
            onClick={() => setScale(rowScale + 0.25)}
          >
            <Icon name="plus" size="sm" />
          </Button>
        </div>
      </div>
      <div className="org-wk__grid" role="grid" aria-label="Weekly working hours calendar">
        <div className="org-wk__corner" />
        {week.map((day) => (
          <div
            key={`h-${day.weekday}`}
            className="org-wk__dayhead"
            data-off={day.intervals.length === 0 ? 'true' : undefined}
            role="columnheader"
          >
            <span>{WEEKDAYS[day.weekday - 1]}</span>
            <span className="org-wk__dayhours">{dayHours(day).toFixed(1)}h</span>
          </div>
        ))}
        <div className="org-wk__hours" aria-hidden="true">
          {Array.from({ length: 24 }, (_, h) => (
            <div key={h} className="org-wk__hour">
              {String(h).padStart(2, '0')}:00
            </div>
          ))}
        </div>
        {week.map((day) => (
          <div
            key={day.weekday}
            className="org-wk__col"
            data-off={day.intervals.length === 0 ? 'true' : undefined}
            data-editable={editable ? 'true' : undefined}
            role="gridcell"
            aria-label={`${WEEKDAYS[day.weekday - 1]} hours`}
            onPointerDown={(e) => beginDrag(e, day, -1, 'create')}
            onPointerMove={(e) => onColMove(e, day)}
            onPointerUp={endDrag}
            onPointerCancel={endDrag}
          >
            {Array.from({ length: 24 }, (_, h) => (
              <div key={h} className="org-wk__cell" />
            ))}
            {day.intervals.map((iv, k) => (
              <Block
                key={k}
                iv={iv}
                label={WEEKDAYS[day.weekday - 1] ?? ''}
                editable={editable}
                selected={selected?.weekday === day.weekday && selected.index === k}
                onPointerDown={(ev, mode) => {
                  ev.stopPropagation();
                  beginDrag(ev, day, k, mode);
                }}
                onRemove={() => {
                  onSelect(null);
                  onChangeDay(day.weekday, {
                    ...day,
                    intervals: day.intervals.filter((_, j) => j !== k),
                  });
                }}
              />
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}
