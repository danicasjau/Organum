import { describe, expect, it } from 'vitest';
import type { AnnotationOut } from '../../lib/api/client';
import {
  chaikin,
  numberAnnotations,
  simplifyRdp,
  smoothPathD,
  smoothStroke,
  type Pt,
} from './annotationGeometry';

describe('annotationGeometry', () => {
  it('RDP keeps endpoints and drops collinear points', () => {
    const line: Pt[] = Array.from({ length: 50 }, (_, i) => [i, 0]);
    expect(simplifyRdp(line, 0.5)).toEqual([
      [0, 0],
      [49, 0],
    ]);
  });

  it('RDP keeps a real corner', () => {
    const pts: Pt[] = [
      [0, 0],
      [5, 0],
      [10, 0],
      [10, 5],
      [10, 10],
    ];
    expect(simplifyRdp(pts, 0.5)).toEqual([
      [0, 0],
      [10, 0],
      [10, 10],
    ]);
  });

  it('Chaikin keeps open endpoints and doubles segments', () => {
    const out = chaikin(
      [
        [0, 0],
        [10, 0],
        [10, 10],
      ],
      1,
    );
    expect(out[0]).toEqual([0, 0]);
    expect(out[out.length - 1]).toEqual([10, 10]);
    expect(out.length).toBe(6);
  });

  it('smoothStroke tolerance follows the zoom (screen px to image units)', () => {
    const jitter: Pt[] = Array.from({ length: 200 }, (_, i) => [i, i % 2 === 0 ? 0 : 1]);
    // At 10% zoom one screen px is 10 image px: the 1px jitter disappears.
    const far = smoothStroke(jitter, 10);
    // At 400% zoom the same jitter is 4 screen px and is kept.
    const near = smoothStroke(jitter, 0.25);
    expect(far.length).toBeLessThan(near.length);
  });

  it('smoothPathD produces a curved path', () => {
    const d = smoothPathD([
      [0, 0],
      [10, 10],
      [20, 0],
    ]);
    expect(d.startsWith('M0.0 0.0')).toBe(true);
    expect(d).toContain('Q');
  });

  it('numbers annotations oldest first', () => {
    const mk = (id: string, at: string) => ({ id, created_at: at }) as AnnotationOut;
    const nums = numberAnnotations([
      mk('b', '2026-01-02T00:00:00Z'),
      mk('a', '2026-01-01T00:00:00Z'),
      mk('c', '2026-01-03T00:00:00Z'),
    ]);
    expect(nums.get('a')).toBe(1);
    expect(nums.get('b')).toBe(2);
    expect(nums.get('c')).toBe(3);
  });
});
