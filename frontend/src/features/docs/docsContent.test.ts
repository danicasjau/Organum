import { describe, expect, it } from 'vitest';
import { CHAPTERS, chaptersFor, searchChapters } from './docsContent';

const captures = Object.keys(import.meta.glob('./captures/*.jpg')).map((p) =>
  p.replace('./captures/', '').replace('.jpg', ''),
);
const ids = (list: { id: string }[]) => list.map((c) => c.id);

describe('documentation', () => {
  it('every chapter has its capture, and no capture is left over', () => {
    expect(CHAPTERS.map((c) => c.capture).sort()).toEqual([...captures].sort());
    expect(new Set(ids([...CHAPTERS])).size).toBe(CHAPTERS.length);
  });
  it('leaves out what the person cannot open', () => {
    const artist = ids(chaptersFor(CHAPTERS, { isSuper: false, isClient: false, capabilities: [] }));
    for (const id of ['cost', 'executive', 'settings-users']) expect(artist).not.toContain(id);
    expect(artist).toContain('gantt');
    const client = ids(
      chaptersFor(CHAPTERS, { isSuper: false, isClient: true, capabilities: ['cost.view'] }),
    );
    for (const id of ['gantt', 'cost', 'confo']) expect(client).not.toContain(id);
    expect(client).toContain('review');
  });
  it('searches all the text', () => {
    expect(ids(searchChapters(CHAPTERS, 'ultra THEMES'))).toEqual(['settings-gui']);
    expect(searchChapters(CHAPTERS, 'no such thing')).toEqual([]);
    expect(searchChapters(CHAPTERS, ' ')).toHaveLength(CHAPTERS.length);
  });
});
