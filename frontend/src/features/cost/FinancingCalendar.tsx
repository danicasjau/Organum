import { useMemo, useState, type DragEvent } from 'react';
import { Button, Icon, Slider, Text } from '../../components/ui';
import type { CostSource, CostState } from '../../lib/api/v04';
import { useI18n, useT } from '../../lib/i18n';

/** One important date of a money source, as shown on the calendar. */
export interface CalendarEvent {
  key: string;
  source: CostSource;
  dateId: string;
  date: string;
  start: string | null;
  label: string;
  state: CostState;
}

export const ZOOMS = ['Day', 'Week', 'Month', 'Year'] as const;
const STATE_LABEL: Record<CostState, string> = {
  pending: 'Task pending',
  done: 'Task done',
  blocked: 'Blocked by another task',
  none: 'No task involved',
};
/** The colour of a day with several dates: the one that needs attention first. */
const RANK: Record<CostState, number> = { pending: 3, blocked: 2, done: 1, none: 0 };
const DRAG = 'application/x-organum-cost-date';

// ---- dates (ISO strings, UTC) ----------------------------------------------------------------
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);
const iso = (d: Date) => d.toISOString().slice(0, 10);
export function shiftDays(at: string, n: number): string {
  const d = day(at);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
}
export function daysBetween(a: string, b: string): number {
  return Math.round((day(b).getTime() - day(a).getTime()) / 86_400_000);
}
const mondayOf = (at: string) => shiftDays(at, -((day(at).getUTCDay() + 6) % 7));
const firstOfMonth = (at: string) => `${at.slice(0, 7)}-01`;
function shiftMonths(at: string, n: number): string {
  const d = day(firstOfMonth(at));
  d.setUTCMonth(d.getUTCMonth() + n);
  return iso(d);
}
/** Six weeks starting on the Monday before the first of the month. */
export function monthCells(at: string): string[] {
  const first = mondayOf(firstOfMonth(at));
  return Array.from({ length: 42 }, (_, i) => shiftDays(first, i));
}

export function eventsOf(sources: ReadonlyArray<CostSource>): CalendarEvent[] {
  return sources
    .flatMap((s) =>
      s.dates.map((d) => ({
        key: `${s.id}:${d.id ?? d.date}`,
        source: s,
        dateId: d.id ?? '',
        date: d.date,
        start: d.start,
        label: d.label || s.name,
        state: d.state ?? (d.requirements.length ? 'pending' : 'none'),
      })),
    )
    .sort((a, b) => a.date.localeCompare(b.date));
}

export function worstState(list: ReadonlyArray<CalendarEvent>): CostState | null {
  return list.reduce<CostState | null>(
    (worst, e) => (worst === null || RANK[e.state] > RANK[worst] ? e.state : worst),
    null,
  );
}

function Chip({
  event,
  canDrag,
  onOpen,
  wide = false,
}: {
  event: CalendarEvent;
  canDrag: boolean;
  onOpen: (e: CalendarEvent) => void;
  wide?: boolean;
}) {
  const t = useT();
  return (
    <button
      type="button"
      className="org-fcal__chip"
      data-state={event.state}
      data-wide={wide ? 'true' : undefined}
      draggable={canDrag}
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, event.key);
        e.dataTransfer.effectAllowed = 'move';
      }}
      title={`${event.source.name}: ${event.label} · ${event.start ? `${event.start} → ` : ''}${event.date} · ${t(STATE_LABEL[event.state])}`}
      onClick={(e) => {
        e.stopPropagation();
        onOpen(event);
      }}
    >
      <span className="org-fcal__dot" aria-hidden="true" />
      <span className="org-fcal__chip-text">
        {wide ? `${event.source.name} · ${event.label}` : event.label}
      </span>
    </button>
  );
}

/**
 * Financing plan as a calendar: a slider zooms from one day to a whole year; every date is
 * coloured by the tasks it needs (done, pending, blocked, or none); a click opens the money source
 * with that date marked; dragging a date to another day moves it.
 */
export function FinancingCalendar({
  sources,
  canDrag,
  onOpen,
  onMove,
}: {
  sources: ReadonlyArray<CostSource>;
  canDrag: boolean;
  onOpen: (source: CostSource, dateId: string) => void;
  onMove?: (source: CostSource, dateId: string, start: string, end: string | null) => void;
}) {
  const t = useT();
  const lang = useI18n((s) => s.lang);
  const events = useMemo(() => eventsOf(sources), [sources]);
  const today = iso(new Date());
  const [zoom, setZoom] = useState(2);
  const [anchor, setAnchor] = useState(
    () => events.find((e) => e.date >= today)?.date ?? events[events.length - 1]?.date ?? today,
  );
  const [over, setOver] = useState<string | null>(null);
  const byDay = useMemo(() => {
    const m = new Map<string, CalendarEvent[]>();
    for (const e of events) m.set(e.date, [...(m.get(e.date) ?? []), e]);
    return m;
  }, [events]);
  const open = (e: CalendarEvent) => onOpen(e.source, e.dateId);
  const scale = ZOOMS[zoom] ?? 'Month';

  const fmt = (at: string, opts: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(lang, { timeZone: 'UTC', ...opts }).format(day(at));
  const weekDays = Array.from({ length: 7 }, (_, i) =>
    fmt(shiftDays('2024-01-01', i), { weekday: 'short' }),
  );
  const move = (dir: number) => {
    if (scale === 'Day') setAnchor(shiftDays(anchor, dir));
    else if (scale === 'Week') setAnchor(shiftDays(anchor, dir * 7));
    else if (scale === 'Month') setAnchor(shiftMonths(anchor, dir));
    else setAnchor(shiftMonths(anchor, dir * 12));
  };
  const title =
    scale === 'Day'
      ? fmt(anchor, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
      : scale === 'Week'
        ? `${fmt(mondayOf(anchor), { day: 'numeric', month: 'short' })} – ${fmt(shiftDays(mondayOf(anchor), 6), { day: 'numeric', month: 'short', year: 'numeric' })}`
        : scale === 'Month'
          ? fmt(anchor, { month: 'long', year: 'numeric' })
          : anchor.slice(0, 4);

  /** Props that let a day take a date dropped on it. */
  const dropOn = (target: string) =>
    canDrag && onMove
      ? {
          'data-drop': over === target ? 'true' : undefined,
          onDragOver: (e: DragEvent) => {
            if (!e.dataTransfer.types.includes(DRAG)) return;
            e.preventDefault();
            setOver(target);
          },
          onDragLeave: () => setOver((cur) => (cur === target ? null : cur)),
          onDrop: (e: DragEvent) => {
            setOver(null);
            const ev = events.find((x) => x.key === e.dataTransfer.getData(DRAG));
            if (!ev || ev.date === target) return;
            e.preventDefault();
            const n = daysBetween(ev.date, target);
            if (ev.start) onMove(ev.source, ev.dateId, shiftDays(ev.start, n), target);
            else onMove(ev.source, ev.dateId, target, null);
          },
        }
      : {};

  const dayCell = (at: string, outside: boolean, many: number) => {
    const list = byDay.get(at) ?? [];
    return (
      <div
        key={at}
        className="org-fcal__cell"
        data-outside={outside ? 'true' : undefined}
        data-today={at === today ? 'true' : undefined}
        data-day={at}
        {...dropOn(at)}
      >
        <button
          type="button"
          className="org-fcal__daynum"
          title={fmt(at, { weekday: 'long', day: 'numeric', month: 'long' })}
          onClick={() => {
            setAnchor(at);
            setZoom(0);
          }}
        >
          {Number(at.slice(8))}
        </button>
        {list.slice(0, many).map((e) => (
          <Chip key={e.key} event={e} canDrag={canDrag} onOpen={open} />
        ))}
        {list.length > many && (
          <button
            type="button"
            className="org-fcal__more"
            onClick={() => {
              setAnchor(at);
              setZoom(0);
            }}
          >
            +{list.length - many}
          </button>
        )}
      </div>
    );
  };

  let body;
  if (scale === 'Day') {
    const list = byDay.get(anchor) ?? [];
    const windows = events.filter((e) => e.start && e.start <= anchor && e.date > anchor);
    body = (
      <div className="org-fcal__day" {...dropOn(anchor)}>
        {list.length === 0 && windows.length === 0 && (
          <Text variant="muted">No dates on this day.</Text>
        )}
        {list.map((e) => (
          <Chip key={e.key} event={e} canDrag={canDrag} onOpen={open} wide />
        ))}
        {windows.length > 0 && (
          <>
            <Text size="sm" variant="muted">
              Being prepared (window open):
            </Text>
            {windows.map((e) => (
              <Chip key={e.key} event={e} canDrag={false} onOpen={open} wide />
            ))}
          </>
        )}
      </div>
    );
  } else if (scale === 'Week') {
    const monday = mondayOf(anchor);
    body = (
      <div className="org-fcal__grid" data-scale="week">
        {weekDays.map((w) => (
          <span key={w} className="org-fcal__head">
            {w}
          </span>
        ))}
        {Array.from({ length: 7 }, (_, i) => dayCell(shiftDays(monday, i), false, 20))}
      </div>
    );
  } else if (scale === 'Month') {
    body = (
      <div className="org-fcal__grid" data-scale="month">
        {weekDays.map((w) => (
          <span key={w} className="org-fcal__head">
            {w}
          </span>
        ))}
        {monthCells(anchor).map((at) => dayCell(at, at.slice(0, 7) !== anchor.slice(0, 7), 3))}
      </div>
    );
  } else {
    const year = anchor.slice(0, 4);
    body = (
      <div className="org-fcal__year">
        {Array.from({ length: 12 }, (_, m) => {
          const first = `${year}-${String(m + 1).padStart(2, '0')}-01`;
          return (
            <div key={first} className="org-fcal__mini">
              <button
                type="button"
                className="org-fcal__mini-title"
                onClick={() => {
                  setAnchor(first);
                  setZoom(2);
                }}
              >
                {fmt(first, { month: 'long' })}
              </button>
              <div className="org-fcal__mini-grid">
                {monthCells(first).map((at) => {
                  const list = byDay.get(at) ?? [];
                  const state = worstState(list);
                  const outside = at.slice(0, 7) !== first.slice(0, 7);
                  return (
                    <button
                      key={at}
                      type="button"
                      className="org-fcal__mini-day"
                      data-outside={outside ? 'true' : undefined}
                      data-state={state ?? undefined}
                      data-today={at === today ? 'true' : undefined}
                      disabled={outside}
                      aria-label={
                        list.length
                          ? `${at}: ${list.map((e) => `${e.source.name} ${e.label}`).join(', ')}`
                          : at
                      }
                      title={list.map((e) => `${e.source.name}: ${e.label}`).join('\n') || at}
                      onClick={() => {
                        const only = list[0];
                        if (list.length === 1 && only) open(only);
                        else {
                          setAnchor(at);
                          setZoom(0);
                        }
                      }}
                    >
                      {Number(at.slice(8))}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <div className="org-fcal" data-ui="financing-calendar" data-scale={scale.toLowerCase()}>
      <div className="org-xpage__bar">
        <Button size="sm" variant="icon" aria-label={t('Previous')} onClick={() => move(-1)}>
          <Icon name="chevron-left" size="sm" />
        </Button>
        <Button size="sm" onClick={() => setAnchor(today)}>
          {t('Today')}
        </Button>
        <Button size="sm" variant="icon" aria-label={t('Next')} onClick={() => move(1)}>
          <Icon name="chevron-right" size="sm" />
        </Button>
        <strong className="org-fcal__title">{title}</strong>
        <span className="org-xpage__grow" />
        <div className="org-fcal__zoom">
          <Slider
            ariaLabel="Calendar scale"
            mode="int"
            min={0}
            max={3}
            step={1}
            showTicks
            valueDisplay="overlay"
            value={zoom}
            onChange={(v) => setZoom(Math.round(v))}
          />
          <span className="org-fcal__scales" aria-hidden="true">
            {ZOOMS.map((z, i) => (
              <button
                key={z}
                type="button"
                tabIndex={-1}
                data-on={i === zoom ? 'true' : undefined}
                onClick={() => setZoom(i)}
              >
                {t(z)}
              </button>
            ))}
          </span>
        </div>
      </div>
      {body}
      <div className="org-fcal__legend" aria-label="Legend">
        {(['pending', 'done', 'blocked', 'none'] as const).map((s) => (
          <span key={s} data-state={s}>
            <span className="org-fcal__dot" aria-hidden="true" />
            {t(STATE_LABEL[s])}
          </span>
        ))}
        {canDrag && onMove && (
          <Text size="sm" variant="muted">
            Drag a date onto another day to move it.
          </Text>
        )}
      </div>
    </div>
  );
}
