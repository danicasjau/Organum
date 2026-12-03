import { create } from 'zustand';

/** Starred and hidden projects are personal: one entry per account, kept in this browser. */
type Mark = 'starred' | 'hidden';
type Marks = Record<string, Partial<Record<Mark, string[]>>>;

const KEY = 'organum.projectMarks';
const NONE: string[] = [];

function load(): Marks {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return raw && typeof raw === 'object' ? (raw as Marks) : {};
  } catch {
    return {};
  }
}

interface MarksState {
  marks: Marks;
  toggle: (account: string, mark: Mark, project: string) => void;
}

export const useProjectMarks = create<MarksState>((set) => ({
  marks: load(),
  toggle: (account, mark, project) =>
    set((s) => {
      const cur = s.marks[account]?.[mark] ?? NONE;
      const next = cur.includes(project) ? cur.filter((p) => p !== project) : [...cur, project];
      const marks = { ...s.marks, [account]: { ...s.marks[account], [mark]: next } };
      try {
        localStorage.setItem(KEY, JSON.stringify(marks));
      } catch {
        // Storage is off: kept until the page is closed.
      }
      return { marks };
    }),
}));

export function useMarked(account: string, mark: Mark): string[] {
  return useProjectMarks((s) => s.marks[account]?.[mark] ?? NONE);
}
