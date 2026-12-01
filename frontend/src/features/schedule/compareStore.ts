import { create } from 'zustand';

/** Where a task sat in an older schedule version (ISO dates, null = unscheduled). */
export interface GhostDates {
  start: string | null;
  finish: string | null;
}

export interface CompareDiffItem {
  kind: string;
  target_id: string;
  op: string;
  fields?: Record<string, unknown>;
}

interface CompareState {
  /** Version being compared against live data, or null when not comparing. */
  versionId: string | null;
  label: string | null;
  /** version → live diff items (fields carry [version, live] pairs). */
  diff: ReadonlyArray<CompareDiffItem>;
  setCompare: (v: { versionId: string; label: string; diff: ReadonlyArray<CompareDiffItem> } | null) => void;
}

/**
 * Shared between the Versions panel and the Gantt: while a version is being
 * compared, the Gantt paints that version's bars as non-interactive ghosts.
 */
export const useScheduleCompareStore = create<CompareState>((set) => ({
  versionId: null,
  label: null,
  diff: [],
  setCompare: (v) =>
    set(v ? { versionId: v.versionId, label: v.label, diff: v.diff } : { versionId: null, label: null, diff: [] }),
}));

/** Build ghost dates from a version→live diff (fields carry [version, live] pairs). */
export function ghostsFromDiff(
  diff: ReadonlyArray<CompareDiffItem>,
  liveDates: (taskId: string) => GhostDates | undefined,
): Record<string, GhostDates> {
  const out: Record<string, GhostDates> = {};
  for (const it of diff) {
    if (it.kind !== 'task' || it.op !== 'changed') continue;
    const f = (it.fields ?? {}) as Record<string, unknown>;
    const pair = (k: string) => (Array.isArray(f[k]) ? (f[k] as unknown[]) : null);
    const s = pair('start');
    const e = pair('finish');
    if (!s && !e) continue;
    const live = liveDates(it.target_id);
    out[it.target_id] = {
      start: s ? ((s[0] as string | null) ?? null) : (live?.start ?? null),
      finish: e ? ((e[0] as string | null) ?? null) : (live?.finish ?? null),
    };
  }
  return out;
}
