import type { CostItem } from '../../lib/api/v04';

/** 950, 12.9K, 4.2M: for axes and bar ends. Exact amounts stay in tooltips and tables. */
export function compact(n: number): string {
  const a = Math.abs(n);
  const f = (v: number, unit: string) => `${Number(v.toFixed(1))}${unit}`;
  if (a >= 999_950) return f(n / 1_000_000, 'M');
  if (a >= 10_000) return f(n / 1000, 'K');
  return String(Math.round(n));
}

/** Smallest 1, 2, 2.5 or 5 times a power of ten that holds the value. */
export function niceMax(v: number): number {
  if (v <= 0) return 0;
  const p = 10 ** Math.floor(Math.log10(v));
  return ([1, 2, 2.5, 5, 10].find((m) => m * p >= v) ?? 10) * p;
}

/** Column path: square at the baseline, rounded at the data end, above or below it. */
export function barChartData(x: number, base: number, w: number, end: number): string {
  const h = Math.abs(base - end);
  if (h < 0.5) return '';
  const r = Math.min(4, w / 2, h);
  const d = end < base ? 1 : -1;
  return `M${x} ${base}V${end + d * r}Q${x} ${end} ${x + r} ${end}H${x + w - r}Q${x + w} ${end} ${x + w} ${end + d * r}V${base}Z`;
}

/**
 * Projected cost per tag, largest first. A cost with several tags counts under its first one, so
 * the bars add up to the total. The tail is folded into "Other".
 */
export function spendByTag(items: ReadonlyArray<CostItem>, keep = 7): [string, number][] {
  const sum = new Map<string, number>();
  for (const i of items) {
    const tag = i.tags[0] ?? 'untagged';
    sum.set(tag, (sum.get(tag) ?? 0) + Math.round(i.projected * 100));
  }
  const all = [...sum].sort((a, b) => b[1] - a[1]);
  const head = all.length > keep + 1 ? all.slice(0, keep) : all;
  const rest = all.slice(head.length).reduce((n, [, v]) => n + v, 0);
  return [...head, ...(rest ? [['Other', rest] as [string, number]] : [])].map(([t, v]) => [
    t,
    v / 100,
  ]);
}
