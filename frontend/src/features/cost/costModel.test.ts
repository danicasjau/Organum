import { describe, expect, it } from 'vitest';
import { addMonths, breakdown, dragItem, emptyItem, filterItems, splitEvenly, totals } from './costModel';

const base = emptyItem('2026-01-31');

describe('costModel mirrors the server maths', () => {
  it('splits a limited cost exactly', () => {
    const b = breakdown({ ...base, type: 'limited', start: '2026-01-15', end: '2026-03-02', amount: 100 });
    expect(Object.values(b)).toEqual([3334, 3333, 3333]);
    expect(splitEvenly(-100, 7).reduce((a, n) => a + n, 0)).toBe(-100);
  });

  it('keeps the total of a limited cost and the rate of a periodical one when resized', () => {
    const lim = dragItem({ ...base, type: 'limited', end: '2026-01-31', amount: 90 }, 'end', 2)!;
    expect(Object.values(breakdown(lim))).toEqual([3000, 3000, 3000]);
    const per = dragItem({ ...base, type: 'periodical', end: '2026-01-31', monthly: 90 }, 'end', 1)!;
    expect(totals([per]).cumulative).toEqual([90, 180]);
  });

  it('only moves one-time costs and refuses inverted periods', () => {
    expect(dragItem(base, 'end', 1)).toBeNull();
    expect(dragItem(base, 'move', 1)?.start).toBe('2026-02-28');
    const lim = { ...base, type: 'limited' as const, end: '2026-02-01' };
    expect(dragItem(lim, 'start', 3)).toBeNull();
  });

  it('handles years and leap days', () => {
    expect(addMonths('2026-12-15', 1)).toBe('2027-01-15');
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29');
    expect(addMonths('2026-01-15', -1)).toBe('2025-12-15');
  });

  it('fills gaps, adds eventualities and filters', () => {
    const a = { ...base, amount: 10, eventualities: [{ delta: -4, date: '2026-03-01', reason: '' }] };
    expect(totals([a])).toEqual({
      months: ['2026-01', '2026-02', '2026-03'],
      spent: [10, 0, -4],
      cumulative: [10, 10, 6],
    });
    const tagged = { ...base, tags: ['rent'] };
    expect(filterItems([base, tagged], ['rent'], '', '')).toEqual([tagged]);
    expect(filterItems([base], [], '2026-02-01', '')).toEqual([]);
  });
});
