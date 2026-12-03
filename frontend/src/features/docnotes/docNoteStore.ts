import { create } from 'zustand';
import type { DocNote } from '../../lib/api/v04';
import type { FileSummaryOut } from '../../lib/api/client';

interface DocNoteState {
  fileId: string | null;
  /** Current PDF page or sheet, from 1. */
  page: number;
  cell: [number, number] | null;
  color: string;
  isPrivate: boolean;
  selected: string | null;
  set: (patch: Partial<Omit<DocNoteState, 'set' | 'open'>>) => void;
  /** Reset the position when another document is opened. */
  open: (fileId: string) => void;
}

/** What the document viewer shows, shared with the annotations panel next to it. */
export const useDocNoteStore = create<DocNoteState>((set, get) => ({
  fileId: null,
  page: 1,
  cell: null,
  color: '#facc15',
  isPrivate: false,
  selected: null,
  set: (patch) => set(patch),
  open: (fileId) => {
    if (get().fileId !== fileId) set({ fileId, page: 1, cell: null, selected: null });
  },
}));

const DOCUMENTS = /\.(pdf|csv|xlsx|xlsm)$/i;

/** Published documents are annotated with notes anchored to a page or a cell. */
export function isDocument(file: Pick<FileSummaryOut, 'id' | 'filename'> | null): boolean {
  return Boolean(file && DOCUMENTS.test(file.filename)) && !(file?.id.startsWith('scenefile:') ?? true);
}

/** Show a note in the viewer. */
export function showNote(n: DocNote): void {
  useDocNoteStore.getState().set({
    selected: n.id,
    page: n.page,
    ...(n.kind === 'cell' ? { cell: [n.data.row ?? 0, n.data.col ?? 0] as [number, number] } : {}),
  });
}

/** Where a message typed in the annotations panel is anchored, or why it cannot be. */
export function noteAnchor(
  filename: string,
  s: Pick<DocNoteState, 'page' | 'cell'>,
): Record<string, unknown> | string {
  if (/\.pdf$/i.test(filename)) return { kind: 'note', page: s.page, data: { x: 0.02, y: 0.02 } };
  if (!s.cell) return 'Pick a cell first';
  return { kind: 'cell', page: s.page, data: { row: s.cell[0], col: s.cell[1] } };
}
