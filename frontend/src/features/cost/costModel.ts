import type { CostItem, CostItemIn, CostType } from '../../lib/api/v04';

export const TYPE_LABEL: Record<CostType, string> = {
  one_time: 'One-time',
  limited: 'Limited time',
  periodical: 'Periodical',
};

export function emptyItem(today: string): CostItemIn {
  return {
    name: '',
    type: 'one_time',
    start: today,
    end: null,
    amount: 0,
    monthly: 0,
    paid: false,
    description: '',
    tags: [],
    task_id: null,
    entities: [],
    eventualities: [],
  };
}

export function toInput(i: CostItem): CostItemIn {
  return {
    rev: i.rev,
    name: i.name,
    type: i.type,
    start: i.start,
    end: i.end,
    amount: i.amount,
    monthly: i.monthly,
    paid: i.paid,
    description: i.description,
    tags: i.tags,
    task_id: i.task_id,
    entities: i.entities ?? [],
    eventualities: i.eventualities.map(({ id, delta, date, reason }) => ({
      id,
      delta,
      date,
      reason,
    })),
  };
}

/** Same rules as the server's cost_math, in cents, for instant feedback while dragging. */
export function monthsBetween(start: string, end: string): string[] {
  const idx = (d: string) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7)) - 1;
  const out: string[] = [];
  for (let i = idx(start); i <= idx(end); i++) {
    out.push(`${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}`);
  }
  return out;
}

const cents = (n: number) => Math.round(n * 100);

export function splitEvenly(total: number, parts: number): number[] {
  if (parts <= 0) return [];
  const sign = total < 0 ? -1 : 1;
  const abs = Math.abs(total);
  const base = Math.floor(abs / parts);
  return Array.from({ length: parts }, (_, i) => sign * (base + (i < abs - base * parts ? 1 : 0)));
}

export function breakdown(i: CostItemIn): Record<string, number> {
  const months =
    i.type === 'one_time' ? [i.start.slice(0, 7)] : monthsBetween(i.start, i.end ?? i.start);
  const parts =
    i.type === 'periodical'
      ? months.map(() => cents(i.monthly))
      : splitEvenly(cents(i.amount), months.length);
  const out: Record<string, number> = {};
  months.forEach((m, n) => (out[m] = (out[m] ?? 0) + (parts[n] ?? 0)));
  for (const e of i.eventualities) {
    const m = (e.date ?? i.start).slice(0, 7);
    out[m] = (out[m] ?? 0) + cents(e.delta);
  }
  return out;
}

export function totals(items: ReadonlyArray<CostItemIn>): {
  months: string[];
  spent: number[];
  cumulative: number[];
} {
  const sum: Record<string, number> = {};
  for (const i of items) {
    for (const [m, v] of Object.entries(breakdown(i))) sum[m] = (sum[m] ?? 0) + v;
  }
  const keys = Object.keys(sum).sort();
  const first = keys[0];
  const last = keys[keys.length - 1];
  if (!first || !last) return { months: [], spent: [], cumulative: [] };
  const months = monthsBetween(first, last);
  let run = 0;
  const spent = months.map((m) => (sum[m] ?? 0) / 100);
  const cumulative = months.map((m) => (run += sum[m] ?? 0) / 100);
  return { months, spent, cumulative };
}

/** Move a date by whole months, keeping the day when the month allows it. */
export function addMonths(date: string, n: number): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7)) - 1 + n;
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const d = new Date(Date.UTC(y, m, Math.min(Number(date.slice(8, 10)), last)));
  return d.toISOString().slice(0, 10);
}

export type DragKind = 'move' | 'start' | 'end';

/** Result of dragging a bar by `n` months, or null when it is not allowed. */
export function dragItem<T extends CostItemIn>(i: T, kind: DragKind, n: number): T | null {
  if (i.type === 'one_time') return kind === 'move' ? { ...i, start: addMonths(i.start, n) } : null;
  const end = i.end ?? i.start;
  const next = {
    ...i,
    start: kind === 'end' ? i.start : addMonths(i.start, n),
    end: kind === 'start' ? end : addMonths(end, n),
  };
  return next.end >= next.start ? next : null;
}

export function filterItems<T extends CostItemIn>(
  items: ReadonlyArray<T>,
  tags: ReadonlyArray<string>,
  from: string,
  to: string,
): T[] {
  return items.filter((i) => {
    if (tags.length && !i.tags.some((t) => tags.includes(t))) return false;
    const end = i.end ?? i.start;
    return (!from || end >= from) && (!to || i.start <= to);
  });
}
