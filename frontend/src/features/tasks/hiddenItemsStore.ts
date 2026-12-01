import { create } from 'zustand';
import type { MenuEntry } from '../../components/ui';

/** Which /tasks view a hidden row or column belongs to. */
export type HideScope = 'grid' | 'matrix' | 'gantt' | 'workload' | 'kanban' | 'review';
export type HideKind = 'col' | 'row';

interface HiddenSet {
  cols: string[];
  rows: string[];
}

const STORAGE_KEY = 'organum.tasksHiddenItems';

function load(): Partial<Record<HideScope, HiddenSet>> {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as Record<string, unknown>;
    const out: Partial<Record<HideScope, HiddenSet>> = {};
    for (const [k, v] of Object.entries(raw)) {
      const o = v as Partial<HiddenSet>;
      out[k as HideScope] = {
        cols: Array.isArray(o.cols) ? o.cols.map(String) : [],
        rows: Array.isArray(o.rows) ? o.rows.map(String) : [],
      };
    }
    return out;
  } catch {
    return {};
  }
}

function save(v: Partial<Record<HideScope, HiddenSet>>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(v));
  } catch {
    // ignore storage access issues
  }
}

interface HiddenItemsState {
  hidden: Partial<Record<HideScope, HiddenSet>>;
  hide: (scope: HideScope, kind: HideKind, id: string) => void;
  showAll: (scope: HideScope) => void;
}

/**
 * Right-click "Hide" on any column or row of the /tasks views, plus a
 * per-view "Show all". Kept per view and remembered between sessions.
 */
export const useHiddenItemsStore = create<HiddenItemsState>((set) => ({
  hidden: load(),
  hide: (scope, kind, id) =>
    set((s) => {
      const cur = s.hidden[scope] ?? { cols: [], rows: [] };
      const key = kind === 'col' ? 'cols' : 'rows';
      if (cur[key].includes(id)) return s;
      const next = { ...s.hidden, [scope]: { ...cur, [key]: [...cur[key], id] } };
      save(next);
      return { hidden: next };
    }),
  showAll: (scope) =>
    set((s) => {
      const next = { ...s.hidden };
      delete next[scope];
      save(next);
      return { hidden: next };
    }),
}));

const EMPTY: string[] = [];

/** Hidden ids of one view, as Sets, plus the actions bound to that view. */
export function useHidden(scope: HideScope) {
  const cols = useHiddenItemsStore((s) => s.hidden[scope]?.cols ?? EMPTY);
  const rows = useHiddenItemsStore((s) => s.hidden[scope]?.rows ?? EMPTY);
  const hide = useHiddenItemsStore((s) => s.hide);
  const showAll = useHiddenItemsStore((s) => s.showAll);
  return {
    hiddenCols: new Set(cols),
    hiddenRows: new Set(rows),
    count: cols.length + rows.length,
    hideCol: (id: string) => hide(scope, 'col', id),
    hideRow: (id: string) => hide(scope, 'row', id),
    showAll: () => showAll(scope),
  };
}

/**
 * Context-menu entries for a column or row: "Hide <label>" and, when
 * something is hidden in this view, "Show all hidden (N)".
 */
export function hideMenu(
  kind: HideKind,
  label: string,
  onHide: () => void,
  hiddenCount: number,
  onShowAll: () => void,
  extra: ReadonlyArray<MenuEntry> = [],
): MenuEntry[] {
  const items: MenuEntry[] = [
    ...extra,
    ...(extra.length > 0 ? [{ id: 'sep-hide', label: '', separator: true }] : []),
    { id: `hide-${kind}`, label: `Hide ${kind === 'col' ? 'column' : 'row'} “${label}”`, onSelect: onHide },
  ];
  if (hiddenCount > 0) {
    items.push({ id: 'show-all', label: `Show all hidden (${hiddenCount})`, onSelect: onShowAll });
  }
  return items;
}
