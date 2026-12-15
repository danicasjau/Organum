import type { GridSortBy } from './tasksStore';

/** The fields the grid orders by; every task row (full or client) has them. */
export interface OrderableTask {
  id: string;
  entity_id?: string | null;
  entity_name?: string | null;
  entity_rel_path?: string | null;
  priority?: string | null;
  ideal_finish_date?: string | null;
}

const PRIORITY_RANK: Record<string, number> = { stopper: 0, high: 1, normal: 2 };

function byDue(a: OrderableTask, b: OrderableTask): number {
  const da = a.ideal_finish_date ?? '';
  const db = b.ideal_finish_date ?? '';
  if (da === db) return 0;
  // Tasks without a due date go last.
  if (!da) return 1;
  if (!db) return -1;
  return da < db ? -1 : 1;
}

function byPriority(a: OrderableTask, b: OrderableTask): number {
  return (PRIORITY_RANK[a.priority ?? 'normal'] ?? 2) - (PRIORITY_RANK[b.priority ?? 'normal'] ?? 2);
}

export function entityKey(t: OrderableTask): string {
  return t.entity_id ?? t.entity_rel_path ?? t.entity_name ?? '';
}

export function entityLabel(t: OrderableTask): string {
  return t.entity_name || t.entity_rel_path || 'No entity';
}

function byEntity(a: OrderableTask, b: OrderableTask): number {
  const pa = (a.entity_rel_path || a.entity_name || '').toLowerCase();
  const pb = (b.entity_rel_path || b.entity_name || '').toLowerCase();
  if (pa !== pb) return pa < pb ? -1 : 1;
  const ka = entityKey(a);
  const kb = entityKey(b);
  return ka === kb ? 0 : ka < kb ? -1 : 1;
}

/** Order the tasks for the chosen preset (stable: ties keep the server order). */
export function presortTasks<T extends OrderableTask>(tasks: readonly T[], sortBy: GridSortBy): T[] {
  if (sortBy === 'none') return [...tasks];
  const cmp =
    sortBy === 'due'
      ? (a: T, b: T) => byDue(a, b) || byPriority(a, b)
      : sortBy === 'priority'
        ? (a: T, b: T) => byPriority(a, b) || byDue(a, b)
        : (a: T, b: T) => byEntity(a, b) || byDue(a, b) || byPriority(a, b);
  return tasks
    .map((t, i) => [t, i] as const)
    .sort(([a, ia], [b, ib]) => cmp(a, b) || ia - ib)
    .map(([t]) => t);
}

export type GridItem<R> =
  | { kind: 'group'; key: string; label: string; count: number; collapsed: boolean }
  | { kind: 'row'; row: R; rowIndex: number };

/**
 * Lines the grid draws. Grouped by entity: a header line per entity, then its tasks unless
 * collapsed. Rows keep their incoming order inside a group (so a column sort still applies).
 * `rowIndex` counts only the task lines that are shown, for cell selection.
 */
export function buildGridItems<R>(
  rows: readonly R[],
  task: (r: R) => OrderableTask,
  grouped: boolean,
  collapsed: ReadonlySet<string>,
): { items: GridItem<R>[]; shownRows: R[] } {
  if (!grouped) {
    return {
      items: rows.map((row, rowIndex) => ({ kind: 'row', row, rowIndex })),
      shownRows: [...rows],
    };
  }
  const groups = new Map<string, { label: string; sample: OrderableTask; rows: R[] }>();
  for (const r of rows) {
    const t = task(r);
    const key = entityKey(t);
    const g = groups.get(key);
    if (g) g.rows.push(r);
    else groups.set(key, { label: entityLabel(t), sample: t, rows: [r] });
  }
  const ordered = [...groups.entries()].sort(([, a], [, b]) => byEntity(a.sample, b.sample));
  const items: GridItem<R>[] = [];
  const shownRows: R[] = [];
  for (const [key, g] of ordered) {
    const isCollapsed = collapsed.has(key);
    items.push({ kind: 'group', key, label: g.label, count: g.rows.length, collapsed: isCollapsed });
    if (isCollapsed) continue;
    for (const row of g.rows) {
      items.push({ kind: 'row', row, rowIndex: shownRows.length });
      shownRows.push(row);
    }
  }
  return { items, shownRows };
}
