import type { AnnotationOut } from '../../lib/api/client';

export type Pt = [number, number];

/** Perpendicular distance of p from the infinite line a-b. */
function perpDist(p: Pt, a: Pt, b: Pt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const len = Math.hypot(dx, dy);
  if (len === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  return Math.abs(dy * p[0] - dx * p[1] + b[0] * a[1] - b[1] * a[0]) / len;
}

/** Ramer-Douglas-Peucker simplification (iterative, keeps the endpoints). */
export function simplifyRdp(points: ReadonlyArray<Pt>, epsilon: number): Pt[] {
  if (points.length < 3 || epsilon <= 0) return points.slice();
  const keep = new Uint8Array(points.length);
  keep[0] = 1;
  keep[points.length - 1] = 1;
  const stack: Array<[number, number]> = [[0, points.length - 1]];
  while (stack.length > 0) {
    const [s, e] = stack.pop()!;
    let maxD = 0;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const d = perpDist(points[i]!, points[s]!, points[e]!);
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx >= 0 && maxD > epsilon) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return points.filter((_, i) => keep[i] === 1);
}

/** Chaikin corner cutting. `closed` wraps the last segment back to the start. */
export function chaikin(points: ReadonlyArray<Pt>, iterations = 2, closed = false): Pt[] {
  let pts = points.slice();
  for (let it = 0; it < iterations; it++) {
    if (pts.length < 3) return pts;
    const out: Pt[] = closed ? [] : [pts[0]!];
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const a = pts[i]!;
      const b = pts[(i + 1) % pts.length]!;
      out.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25]);
      out.push([a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]);
    }
    if (!closed) out.push(pts[pts.length - 1]!);
    pts = out;
  }
  return pts;
}

/**
 * Clean up a captured free-hand path. `pxToUnits` converts one screen pixel
 * into stored (image) units, so the tolerance follows what the artist saw:
 * a stroke drawn at 10% on a 8K plate is simplified as much as one drawn at
 * 100% on a small one, which keeps big pictures from collecting jittery,
 * over-dense paths.
 */
export function smoothStroke(points: ReadonlyArray<Pt>, pxToUnits: number, closed = false): Pt[] {
  if (points.length < 3) return points.slice();
  const simplified = simplifyRdp(points, 0.6 * pxToUnits);
  const smooth = chaikin(simplified, 2, closed);
  // Round to 1/100 of an image pixel: keeps the JSON small without visible loss.
  return smooth.map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100]);
}

/** SVG path data through the points using quadratic mid-point curves. */
export function smoothPathD(screenPts: ReadonlyArray<Pt>, closed = false): string {
  const n = screenPts.length;
  if (n === 0) return '';
  const f = (v: number) => v.toFixed(1);
  if (n < 3) {
    return screenPts.map((p, i) => `${i === 0 ? 'M' : 'L'}${f(p[0])} ${f(p[1])}`).join(' ');
  }
  const mid = (a: Pt, b: Pt): Pt => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
  let d: string;
  if (closed) {
    const m0 = mid(screenPts[n - 1]!, screenPts[0]!);
    d = `M${f(m0[0])} ${f(m0[1])}`;
    for (let i = 0; i < n; i++) {
      const c = screenPts[i]!;
      const m = mid(c, screenPts[(i + 1) % n]!);
      d += ` Q${f(c[0])} ${f(c[1])} ${f(m[0])} ${f(m[1])}`;
    }
    return `${d} Z`;
  }
  d = `M${f(screenPts[0]![0])} ${f(screenPts[0]![1])}`;
  for (let i = 1; i < n - 1; i++) {
    const c = screenPts[i]!;
    const m = mid(c, screenPts[i + 1]!);
    d += ` Q${f(c[0])} ${f(c[1])} ${f(m[0])} ${f(m[1])}`;
  }
  const last = screenPts[n - 1]!;
  return `${d} L${f(last[0])} ${f(last[1])}`;
}

/**
 * Stable 1-based numbers for a file's annotations, oldest first. Shared by the
 * canvas badges, the inspector list and the prev/next navigation so "#3" means
 * the same note everywhere.
 */
export function numberAnnotations(list: ReadonlyArray<AnnotationOut>): Map<string, number> {
  const sorted = [...list].sort(
    (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  );
  return new Map(sorted.map((a, i) => [a.id, i + 1]));
}

/** Annotations ordered by their number. */
export function orderedAnnotations(list: ReadonlyArray<AnnotationOut>): AnnotationOut[] {
  return [...list].sort(
    (a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  );
}

/**
 * Bring an annotation into view: seek time-based media to its first frame and
 * restore the 3D camera it was drawn from.
 */
export function jumpToAnnotation(
  ann: AnnotationOut,
  onUpdateState?: (patch: { frozen?: boolean; activeTextureIndex?: number | null }) => void,
): void {
  const camPose = ann.camera_json;
  if (ann.frame_in !== null && ann.frame_in !== undefined) {
    window.dispatchEvent(new CustomEvent('organum:seek-frame', { detail: ann.frame_in }));
  }
  if (camPose) {
    onUpdateState?.({ frozen: false, activeTextureIndex: null });
    window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('organum:jump-camera', { detail: camPose }));
    }, 30);
  }
}
