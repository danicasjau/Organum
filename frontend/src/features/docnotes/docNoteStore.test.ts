import { describe, expect, it } from 'vitest';
import { isDocument, noteAnchor, useDocNoteStore } from './docNoteStore';

describe('document notes in the annotations panel', () => {
  it('only published documents use them', () => {
    expect(isDocument({ id: 'a', filename: 'Script.PDF' })).toBe(true);
    expect(isDocument({ id: 'a', filename: 'beauty.exr' })).toBe(false);
    expect(isDocument({ id: 'scenefile:t:x.pdf', filename: 'x.pdf' })).toBe(false);
    expect(isDocument(null)).toBe(false);
  });
  it('anchors to the open page or the picked cell', () => {
    expect(noteAnchor('a.pdf', { page: 3, cell: null })).toMatchObject({ kind: 'note', page: 3 });
    expect(noteAnchor('a.xlsx', { page: 1, cell: null })).toBe('Pick a cell first');
    expect(noteAnchor('a.csv', { page: 2, cell: [4, 1] })).toMatchObject({
      kind: 'cell',
      data: { row: 4, col: 1 },
    });
  });
  it('forgets the position when another file opens, and only then', () => {
    const s = useDocNoteStore.getState();
    s.open('one');
    s.set({ page: 5, selected: 'n' });
    s.open('one');
    expect(useDocNoteStore.getState().page).toBe(5);
    s.open('two');
    expect(useDocNoteStore.getState()).toMatchObject({ page: 1, selected: null });
  });
});
