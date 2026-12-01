import { describe, expect, it } from 'vitest';
import type { CostItem } from '../../lib/api/v04';
import { barChartData, compact, niceMax, spendByTag } from './chartModel';

const item = (projected: number, ...tags: string[]) => ({ projected, tags }) as unknown as CostItem;

describe('chartModel', () => {
  it('formats axis numbers', () => {
    expect([0, 950, 12_900, 4_200_000, 999_999].map(compact)).toEqual(['0', '950', '12.9K', '4.2M', '1M']);
  });
  it('rounds the axis up to a clean number', () => {
    expect([0, 3, 12, 24, 87, 100].map(niceMax)).toEqual([0, 5, 20, 25, 100, 100]);
  });
  it('tag bars always add up to the total', () => {
    const items = [item(0.1, 'a', 'b'), item(0.2, 'a'), item(5)];
    expect(spendByTag(items)).toEqual([['untagged', 5], ['a', 0.3]]);
    const many = Array.from({ length: 12 }, (_, i) => item(i + 1, `t${i}`));
    const rows = spendByTag(many);
    expect(rows).toHaveLength(8);
    expect(rows.reduce((n, r) => n + r[1], 0)).toBe(78);
  });
  it('draws nothing for an empty column', () => {
    expect(barChartData(0, 10, 5, 10)).toBe('');
    expect(barChartData(0, 10, 10, 30)).toContain('V26');
  });
});
