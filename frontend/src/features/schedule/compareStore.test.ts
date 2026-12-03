import { describe, expect, it } from 'vitest';
import { ghostsFromDiff } from './compareStore';

describe('ghostsFromDiff', () => {
  it('takes the version side of start/finish pairs and falls back to live', () => {
    const g = ghostsFromDiff(
      [
        { kind: 'task', target_id: 't1', op: 'changed', fields: { start: ['2026-01-01', '2026-01-05'] } },
        { kind: 'task', target_id: 't2', op: 'changed', fields: { assignments: [[], []] } },
        { kind: 'milestone', target_id: 'm1', op: 'changed', fields: { date: ['a', 'b'] } },
      ],
      (id) => (id === 't1' ? { start: '2026-01-05', finish: '2026-01-09' } : undefined),
    );
    expect(g).toEqual({ t1: { start: '2026-01-01', finish: '2026-01-09' } });
  });
});
