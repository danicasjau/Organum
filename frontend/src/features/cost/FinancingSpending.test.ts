import { describe, expect, it } from 'vitest';
import { cumulate, monthRange, parseAmount } from './FinancingSpending';

describe('financing spending helpers', () => {
  it('adds up month by month, skipping months without a value', () => {
    expect(cumulate([10.1, null, 0.2, 5])).toEqual([10.1, 10.1, 10.3, 15.3]);
    expect(cumulate([])).toEqual([]);
  });

  it('lists every month between two, across years', () => {
    expect(monthRange('2026-11', '2027-02')).toEqual(['2026-11', '2026-12', '2027-01', '2027-02']);
    expect(monthRange('2026-05', '2026-04')).toEqual([]);
  });

  it('reads amounts with either decimal mark, and empty as no value', () => {
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('  ')).toBeNull();
    expect(parseAmount('1234.5')).toBe(1234.5);
    expect(parseAmount('1 234,5')).toBe(1234.5);
    expect(parseAmount('1.234,50')).toBe(1234.5);
    expect(parseAmount('1,234.50')).toBe(1234.5);
    expect(parseAmount('-20')).toBe(-20);
    expect(parseAmount('abc')).toBeNaN();
  });
});
