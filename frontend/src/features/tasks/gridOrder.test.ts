import { describe, expect, it } from 'vitest';
import { buildGridItems, presortTasks, type OrderableTask } from './gridOrder';

const t = (id: string, extra: Partial<OrderableTask>): OrderableTask => ({ id, ...extra });

const tasks = [
  t('a', { entity_id: 'e2', entity_name: 'sh020', priority: 'normal', ideal_finish_date: '2026-05-10' }),
  t('b', { entity_id: 'e1', entity_name: 'sh010', priority: 'stopper', ideal_finish_date: null }),
  t('c', { entity_id: 'e2', entity_name: 'sh020', priority: 'high', ideal_finish_date: '2026-05-01' }),
  t('d', { entity_id: 'e1', entity_name: 'sh010', priority: 'normal', ideal_finish_date: '2026-05-03' }),
];
const ids = (xs: OrderableTask[]) => xs.map((x) => x.id);

describe('presortTasks', () => {
  it('orders by due date with undated tasks last', () => {
    expect(ids(presortTasks(tasks, 'due'))).toEqual(['c', 'd', 'a', 'b']);
  });
  it('orders by priority, then due date', () => {
    expect(ids(presortTasks(tasks, 'priority'))).toEqual(['b', 'c', 'd', 'a']);
  });
  it('orders by entity, then due date', () => {
    expect(ids(presortTasks(tasks, 'entity'))).toEqual(['d', 'b', 'c', 'a']);
  });
  it('keeps the server order for none', () => {
    expect(ids(presortTasks(tasks, 'none'))).toEqual(['a', 'b', 'c', 'd']);
  });
});

describe('buildGridItems', () => {
  it('adds one header per entity and hides collapsed tasks', () => {
    const sorted = presortTasks(tasks, 'entity');
    const { items, shownRows } = buildGridItems(sorted, (x) => x, true, new Set(['e1']));
    expect(items.map((i) => (i.kind === 'group' ? `#${i.label}:${i.count}` : i.row.id))).toEqual([
      '#sh010:2',
      '#sh020:2',
      'c',
      'a',
    ]);
    expect(ids(shownRows)).toEqual(['c', 'a']);
    const rowItem = items[3];
    expect(rowItem?.kind === 'row' && rowItem.rowIndex).toBe(1);
  });
  it('is a plain list when not grouped', () => {
    const { items } = buildGridItems(tasks, (x) => x, false, new Set());
    expect(items.every((i) => i.kind === 'row')).toBe(true);
  });
});
