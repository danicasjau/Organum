import { useRef, type PointerEvent } from 'react';

/**
 * Photoshop-style Zoom tool (Z) shared by the 2D viewers.
 *  - click: zoom in 2x around the cursor; Alt+click: zoom out 2x
 *  - drag left/right: scrubby zoom anchored where the drag started
 * `zoomAt(sx, sy, nextZoom)` must keep the image point under the viewport
 * position (sx, sy) fixed, exactly like wheel zoom does.
 */
export function useZoomTool(opts: {
  active: boolean;
  zoom: number;
  min: number;
  max: number;
  zoomAt: (sx: number, sy: number, nextZoom: number) => void;
}) {
  const optsRef = useRef(opts);
  optsRef.current = opts;
  const dragRef = useRef<{
    pointerId: number;
    clientX: number;
    sx: number;
    sy: number;
    startZoom: number;
    alt: boolean;
    moved: boolean;
  } | null>(null);

  const clamp = (z: number) => Math.max(optsRef.current.min, Math.min(optsRef.current.max, z));

  const onPointerDown = (e: PointerEvent<HTMLElement>): boolean => {
    if (!optsRef.current.active || e.button !== 0) return false;
    if (e.pointerType === 'pen' && e.pressure <= 0) return true;
    const rect = e.currentTarget.getBoundingClientRect();
    dragRef.current = {
      pointerId: e.pointerId,
      clientX: e.clientX,
      sx: e.clientX - rect.left,
      sy: e.clientY - rect.top,
      startZoom: optsRef.current.zoom,
      alt: e.altKey,
      moved: false,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.preventDefault();
    return true;
  };

  const onPointerMove = (e: PointerEvent<HTMLElement>): boolean => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return false;
    if ((e.buttons & 1) === 0) {
      dragRef.current = null;
      return true;
    }
    const dx = e.clientX - d.clientX;
    if (!d.moved && Math.abs(dx) < 4) return true;
    d.moved = true;
    optsRef.current.zoomAt(d.sx, d.sy, clamp(d.startZoom * 2 ** (dx / 160)));
    return true;
  };

  const onPointerUp = (e: PointerEvent<HTMLElement>): boolean => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return false;
    dragRef.current = null;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    if (!d.moved) {
      const factor = d.alt || e.altKey ? 0.5 : 2;
      optsRef.current.zoomAt(d.sx, d.sy, clamp(d.startZoom * factor));
    }
    return true;
  };

  return { onPointerDown, onPointerMove, onPointerUp };
}
