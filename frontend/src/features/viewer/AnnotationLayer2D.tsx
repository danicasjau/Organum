import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent,
} from 'react';
import { readCssToken } from '../../components/ui/Theme/readCssToken';
import { apiClient, isScenefilePreviewId, type AnnotationOut } from '../../lib/api/client';
import { useProjectStore } from '../project/projectStore';
import { numberAnnotations, smoothPathD, smoothStroke } from './annotationGeometry';
import { useViewerStore } from './viewerStore';
import './AnnotationLayer2D.css';

export interface VectorStroke {
  id: string;
  tool: 'free' | 'closed' | 'rect' | 'ellipse';
  color: string;
  size: number;
  closedFill?: boolean;
  /** 0–1; absent = opaque. */
  opacity?: number;
  /**
   * 'image': `size` is in image pixels and the rendered width follows the
   * zoom (Photoshop-style). Absent on legacy strokes, whose size is screen px.
   */
  unit?: 'image';
  points: Array<[number, number]>;
}

/** Stroke half-width expressed in stored (image) units, for hit testing. */
function strokeWidthUnits(s: VectorStroke): number {
  return s.unit === 'image' ? s.size : 0;
}

interface LaserStroke {
  points: Array<[number, number]>;
  color: string;
  size: number;
  createdAt: number;
}

const LASER_DURATION_MS = 1500;

function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function hitTestStroke(stroke: VectorStroke, x: number, y: number, threshold: number): boolean {
  if (stroke.points.length === 0) return false;
  if (stroke.tool === 'rect' && stroke.points.length >= 2) {
    const [x0, y0] = stroke.points[0]!;
    const [x1, y1] = stroke.points[1]!;
    const minX = Math.min(x0, x1) - threshold;
    const maxX = Math.max(x0, x1) + threshold;
    const minY = Math.min(y0, y1) - threshold;
    const maxY = Math.max(y0, y1) + threshold;
    return x >= minX && x <= maxX && y >= minY && y <= maxY;
  }
  for (let i = 0; i < stroke.points.length; i++) {
    const a = stroke.points[i]!;
    const b = stroke.points[Math.min(i + 1, stroke.points.length - 1)]!;
    if (distToSegment(x, y, a[0], a[1], b[0], b[1]) <= threshold) return true;
  }
  return false;
}

function isAnnVisibleAtFrame(ann: AnnotationOut, currentFrame: number): boolean {
  if (ann.frame_in === null || ann.frame_in === undefined) return true;
  const fOut = ann.frame_out ?? ann.frame_in;
  return currentFrame >= ann.frame_in && currentFrame <= fOut;
}

export interface AnnotationLayer2DProps {
  fileId: string;
  imgOriginX: number;
  imgOriginY: number;
  zoom: number;
  viewportWidth: number;
  viewportHeight: number;
  interactive: boolean;
  noteDraft: string;
  onNoteDraftChange: (note: string) => void;
  cameraJson?: Record<string, unknown> | null;
  isTimeBased?: boolean;
  currentFrame?: number;
  frameRate?: number;
  coordSpace?: 'image' | 'uv';
  yFlip?: boolean;
}

export function AnnotationLayer2D({
  fileId,
  imgOriginX,
  imgOriginY,
  zoom,
  viewportWidth,
  viewportHeight,
  interactive,
  noteDraft,
  onNoteDraftChange,
  cameraJson,
  isTimeBased = false,
  currentFrame = 0,
  frameRate = 24,
  coordSpace = 'image',
  yFlip = false,
}: AnnotationLayer2DProps) {
  const queryClient = useQueryClient();
  const activeProjectUuid = useProjectStore((s) => s.activeProjectUuid);
  const activeTool = useViewerStore((s) => s.activeTool);
  const strokeColor = useViewerStore((s) => s.strokeColor);
  const strokeSize = useViewerStore((s) => s.strokeSize);
  const strokeOpacity = useViewerStore((s) => s.strokeOpacity);
  const closedFill = useViewerStore((s) => s.closedFill);
  const showAnnotations = useViewerStore((s) => s.showAnnotations);
  const setSaveStatus = useViewerStore((s) => s.setSaveStatus);
  const ghostNeighbors = useViewerStore((s) => s.ghostNeighbors);
  const selectedAnnotationId = useViewerStore((s) => s.selectedAnnotationId);
  const setSelectedAnnotationId = useViewerStore((s) => s.setSelectedAnnotationId);

  const { data: savedList = [], isFetching } = useQuery({
    queryKey: ['annotations', activeProjectUuid, fileId],
    queryFn: () => apiClient.listAnnotations(fileId, activeProjectUuid),
    enabled: Boolean(activeProjectUuid && fileId && !isScenefilePreviewId(fileId)),
  });

  const [activeAnnId, setActiveAnnId] = useState<string | null>(null);
  const [strokes, setStrokes] = useState<VectorStroke[]>([]);
  const [undoStack, setUndoStack] = useState<VectorStroke[][]>([]);
  const [redoStack, setRedoStack] = useState<VectorStroke[][]>([]);
  const [draftStroke, setDraftStroke] = useState<VectorStroke | null>(null);
  const [hoverPt, setHoverPt] = useState<[number, number] | null>(null);
  const draftRef = useRef<VectorStroke | null>(null);
  const drawingPointerRef = useRef<number | null>(null);
  const annNumbers = useMemo(() => numberAnnotations(savedList), [savedList]);

  const laserCanvasRef = useRef<HTMLCanvasElement>(null);
  const laserStrokesRef = useRef<LaserStroke[]>([]);
  const activeLaserRef = useRef<LaserStroke | null>(null);
  const activeAnnIdRef = useRef<string | null>(null);
  activeAnnIdRef.current = activeAnnId;
  const autosaveTimerRef = useRef<number | null>(null);
  const hydratedFileRef = useRef<string | null>(null);
  const savingRef = useRef(false);

  const toScreenX = useCallback((ix: number) => imgOriginX + ix * zoom, [imgOriginX, zoom]);
  const toScreenY = useCallback(
    (iy: number) => (yFlip ? imgOriginY - iy * zoom : imgOriginY + iy * zoom),
    [imgOriginY, zoom, yFlip],
  );

  // Sync loaded server annotations into active stroke session on file switch
  useEffect(() => {
    hydratedFileRef.current = null;
    activeAnnIdRef.current = null;
    setActiveAnnId(null);
    setStrokes([]);
    onNoteDraftChange('');
    setUndoStack([]);
    setRedoStack([]);
    setSaveStatus('idle');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fileId]);

  useEffect(() => {
    if (isFetching || savingRef.current || !activeAnnId) return;
    if (!savedList.some((a) => a.id === activeAnnId)) {
      activeAnnIdRef.current = null;
      setActiveAnnId(null);
      setStrokes([]);
      onNoteDraftChange('');
      hydratedFileRef.current = fileId;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedList, isFetching, activeAnnId, fileId]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      const st = useViewerStore.getState().saveStatus;
      if (st === 'saving' || st === 'error') {
        e.preventDefault();
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const persistNow = useCallback(
    async (nextStrokes: VectorStroke[], nextNote: string, currentAnnId: string | null) => {
      if (nextStrokes.length === 0 && !nextNote.trim() && !currentAnnId) return;
      savingRef.current = true;
      setSaveStatus('saving');
      try {
        const st = useViewerStore.getState();
        const frameIn = isTimeBased
          ? st.annotationScope === 'range'
            ? st.annotationFrameIn
            : currentFrame
          : undefined;
        const frameOut = isTimeBased
          ? st.annotationScope === 'range'
            ? st.annotationFrameOut
            : currentFrame
          : undefined;

        let saved: AnnotationOut;
        if (currentAnnId) {
          saved = await apiClient.updateAnnotation(
            fileId,
            currentAnnId,
            {
              note_text: nextNote,
              vector_json: nextStrokes as unknown as Array<Record<string, unknown>>,
              ...(isTimeBased ? { frame_in: frameIn, frame_out: frameOut, time_base: frameRate } : {}),
            },
            activeProjectUuid,
          );
        } else {
          saved = await apiClient.createAnnotation(
            fileId,
            {
              kind: '2d',
              coord_space: coordSpace,
              note_text: nextNote,
              vector_json: nextStrokes as unknown as Array<Record<string, unknown>>,
              camera_json: cameraJson ?? undefined,
              ...(isTimeBased ? { frame_in: frameIn, frame_out: frameOut, time_base: frameRate } : {}),
            },
            activeProjectUuid,
          );
          hydratedFileRef.current = fileId;
          activeAnnIdRef.current = saved.id;
          setActiveAnnId(saved.id);
        }
        await queryClient.refetchQueries({ queryKey: ['annotations', activeProjectUuid, fileId] });
        setSaveStatus('saved');
      } catch (err) {
        setSaveStatus('error', err instanceof Error ? err.message : 'Autosave failed');
      } finally {
        savingRef.current = false;
      }
    },
    [
      activeProjectUuid,
      coordSpace,
      fileId,
      queryClient,
      setSaveStatus,
      cameraJson,
      isTimeBased,
      currentFrame,
      frameRate,
    ],
  );

  const scheduleAutosave = useCallback(
    (nextStrokes: VectorStroke[], nextNote: string) => {
      if (autosaveTimerRef.current) window.clearTimeout(autosaveTimerRef.current);
      setSaveStatus('saving');
      autosaveTimerRef.current = window.setTimeout(() => {
        void persistNow(nextStrokes, nextNote, activeAnnIdRef.current);
      }, 450);
    },
    [persistNow, setSaveStatus],
  );

  useEffect(() => {
    const activeAnn = savedList.find((a) => a.id === activeAnnId);
    const baselineNote = activeAnn?.note_text ?? '';
    if (noteDraft !== baselineNote && (strokes.length > 0 || noteDraft.trim().length > 0 || activeAnnId)) {
      scheduleAutosave(strokes, noteDraft);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noteDraft]);

  useEffect(() => {
    const onSubmitAnn = async (e: Event) => {
      const ce = e as CustomEvent<{ handled?: boolean }>;
      if (ce.detail) ce.detail.handled = true;
      if (autosaveTimerRef.current) {
        window.clearTimeout(autosaveTimerRef.current);
        autosaveTimerRef.current = null;
      }
      if (strokes.length === 0 && !noteDraft.trim() && !activeAnnIdRef.current) return;
      await persistNow(strokes, noteDraft, activeAnnIdRef.current);
      activeAnnIdRef.current = null;
      setActiveAnnId(null);
      setStrokes([]);
      setUndoStack([]);
      setRedoStack([]);
      onNoteDraftChange('');
      hydratedFileRef.current = fileId;
    };
    window.addEventListener('organum:submit-annotation', onSubmitAnn);
    return () => window.removeEventListener('organum:submit-annotation', onSubmitAnn);
  }, [fileId, strokes, noteDraft, persistNow, onNoteDraftChange]);

  useEffect(() => {
    const onUndo = () => {
      if (undoStack.length === 0) return;
      const prev = undoStack[undoStack.length - 1]!;
      setRedoStack((r) => [...r, strokes]);
      setUndoStack((u) => u.slice(0, -1));
      setStrokes(prev);
      scheduleAutosave(prev, noteDraft);
    };
    const onRedo = () => {
      if (redoStack.length === 0) return;
      const next = redoStack[redoStack.length - 1]!;
      setUndoStack((u) => [...u, strokes]);
      setRedoStack((r) => r.slice(0, -1));
      setStrokes(next);
      scheduleAutosave(next, noteDraft);
    };
    const onClear = () => {
      setUndoStack((u) => [...u, strokes]);
      setRedoStack([]);
      setStrokes([]);
      scheduleAutosave([], noteDraft);
    };
    window.addEventListener('organum:undo', onUndo);
    window.addEventListener('organum:redo', onRedo);
    window.addEventListener('organum:clear-strokes', onClear);
    return () => {
      window.removeEventListener('organum:undo', onUndo);
      window.removeEventListener('organum:redo', onRedo);
      window.removeEventListener('organum:clear-strokes', onClear);
    };
  }, [undoStack, redoStack, strokes, noteDraft, scheduleAutosave]);

  useEffect(() => {
    let rafId = 0;
    const draw = () => {
      const canvas = laserCanvasRef.current;
      if (canvas) {
        canvas.width = viewportWidth;
        canvas.height = viewportHeight;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.clearRect(0, 0, canvas.width, canvas.height);
          const now = performance.now();
          laserStrokesRef.current = laserStrokesRef.current.filter(
            (ls) => now - ls.createdAt < LASER_DURATION_MS,
          );
          const all = activeLaserRef.current
            ? [...laserStrokesRef.current, activeLaserRef.current]
            : laserStrokesRef.current;
          for (const ls of all) {
            if (ls.points.length < 2) continue;
            const age = now - ls.createdAt;
            const alpha = Math.max(0, 1 - age / LASER_DURATION_MS);
            ctx.save();
            ctx.globalAlpha = alpha;
            ctx.strokeStyle = ls.color;
            ctx.lineWidth = ls.size;
            ctx.lineCap = 'round';
            ctx.lineJoin = 'round';
            ctx.beginPath();
            ls.points.forEach(([ix, iy], idx) => {
              const sx = toScreenX(ix);
              const sy = toScreenY(iy);
              if (idx === 0) ctx.moveTo(sx, sy);
              else ctx.lineTo(sx, sy);
            });
            ctx.stroke();
            ctx.restore();
          }
        }
      }
      if (laserStrokesRef.current.length > 0 || activeLaserRef.current) {
        rafId = requestAnimationFrame(draw);
      }
    };
    if (laserStrokesRef.current.length > 0 || activeLaserRef.current) {
      rafId = requestAnimationFrame(draw);
    }
    return () => cancelAnimationFrame(rafId);
  });

  const toStoredXY = (sx: number, sy: number): [number, number] => {
    const x = (sx - imgOriginX) / zoom;
    const y = yFlip ? (imgOriginY - sy) / zoom : (sy - imgOriginY) / zoom;
    return [x, y];
  };

  const toStoredCoords = (e: PointerEvent<SVGSVGElement>): [number, number] => {
    const rect = e.currentTarget.getBoundingClientRect();
    return toStoredXY(e.clientX - rect.left, e.clientY - rect.top);
  };

  /** True while the primary button is held, or a pen tip touches the tablet. */
  const isPressing = (e: { buttons: number; pointerType: string; pressure: number }) =>
    (e.buttons & 1) === 1 && (e.pointerType !== 'pen' || e.pressure > 0);

  const isDrawTool =
    activeTool === 'free' ||
    activeTool === 'closed' ||
    activeTool === 'rect' ||
    activeTool === 'ellipse';

  const finishStroke = (svg: SVGSVGElement | null, pointerId: number | null) => {
    if (svg && pointerId !== null && svg.hasPointerCapture(pointerId)) {
      svg.releasePointerCapture(pointerId);
    }
    drawingPointerRef.current = null;

    if (activeLaserRef.current) {
      laserStrokesRef.current.push({ ...activeLaserRef.current, createdAt: performance.now() });
      activeLaserRef.current = null;
      return;
    }

    const draft = draftRef.current;
    draftRef.current = null;
    setDraftStroke(null);
    if (!draft || draft.points.length < 2) return;
    const committed: VectorStroke =
      draft.tool === 'free' || draft.tool === 'closed'
        ? { ...draft, points: smoothStroke(draft.points, 1 / zoom, draft.tool === 'closed') }
        : draft;
    const next = [...strokes, committed];
    setUndoStack((u) => [...u, strokes]);
    setRedoStack([]);
    setStrokes(next);
    scheduleAutosave(next, noteDraft);
  };

  const handlePointerDown = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive || e.button !== 0 || e.altKey) return;
    // A pen hovering or pressing only its barrel button must never paint.
    if (e.pointerType === 'pen' && e.pressure <= 0) return;
    e.stopPropagation();
    e.preventDefault();
    const pt = toStoredCoords(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingPointerRef.current = e.pointerId;

    if (activeTool === 'laser') {
      activeLaserRef.current = {
        points: [pt],
        color: readCssToken('--laser', '#ef4444'),
        size: Math.max(2, Math.min(24, strokeSize * zoom)),
        createdAt: performance.now(),
      };
      setDraftStroke((d) => d);
      return;
    }

    if (activeTool === 'eraser') {
      const hitIdx = strokes.findIndex((s) =>
        hitTestStroke(s, pt[0], pt[1], Math.max(10 / zoom, strokeWidthUnits(s) / 2)),
      );
      if (hitIdx >= 0) {
        const next = strokes.filter((_, i) => i !== hitIdx);
        setUndoStack((u) => [...u, strokes]);
        setRedoStack([]);
        setStrokes(next);
        scheduleAutosave(next, noteDraft);
      }
      return;
    }

    if (isDrawTool) {
      const draft: VectorStroke = {
        id: `s_${Date.now()}`,
        tool: activeTool,
        color: strokeColor,
        size: strokeSize,
        opacity: strokeOpacity < 1 ? strokeOpacity : undefined,
        unit: 'image',
        closedFill: activeTool === 'closed' ? closedFill : false,
        points: [pt],
      };
      draftRef.current = draft;
      setDraftStroke(draft);
    }
  };

  const handlePointerMove = (e: PointerEvent<SVGSVGElement>) => {
    if (!interactive) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (isDrawTool) setHoverPt([e.clientX - rect.left, e.clientY - rect.top]);
    if (drawingPointerRef.current !== e.pointerId) return;

    // Button released or pen lifted without a pointerup reaching us (tablet
    // drivers and Windows Ink do this): end the stroke instead of painting
    // while hovering.
    if (!isPressing(e)) {
      finishStroke(e.currentTarget, e.pointerId);
      return;
    }

    const native = e.nativeEvent;
    const samples =
      typeof native.getCoalescedEvents === 'function' ? native.getCoalescedEvents() : [];
    const events = samples.length > 0 ? samples : [native];
    const pts = events.map((ev) => toStoredXY(ev.clientX - rect.left, ev.clientY - rect.top));
    const last = pts[pts.length - 1]!;

    if (activeTool === 'laser' && activeLaserRef.current) {
      activeLaserRef.current.points.push(...pts);
      activeLaserRef.current.createdAt = performance.now();
      return;
    }

    const draft = draftRef.current;
    if (!draft) return;
    let next: VectorStroke;
    if (draft.tool === 'rect' || draft.tool === 'ellipse') {
      next = { ...draft, points: [draft.points[0]!, last] };
    } else {
      // Drop samples closer than ~1.5 screen px to the previous one: high-rate
      // tablets otherwise produce thousands of near-duplicate points.
      const minDist = 1.5 / zoom;
      const out = draft.points.slice();
      for (const p of pts) {
        const prev = out[out.length - 1]!;
        if (Math.hypot(p[0] - prev[0], p[1] - prev[1]) >= minDist) out.push(p);
      }
      if (out.length === draft.points.length) return;
      next = { ...draft, points: out };
    }
    draftRef.current = next;
    setDraftStroke(next);
  };

  const handlePointerEnd = (e: PointerEvent<SVGSVGElement>) => {
    if (drawingPointerRef.current !== e.pointerId) return;
    finishStroke(e.currentTarget, e.pointerId);
  };

  const widthPx = (s: VectorStroke) =>
    s.unit === 'image' ? Math.max(0.5, s.size * zoom) : s.size;

  const renderShape = (s: VectorStroke) => {
    if (s.points.length === 0) return null;
    const shape = renderShapeInner(s);
    return s.opacity !== undefined && s.opacity < 1 && shape ? (
      <g key={s.id} opacity={s.opacity}>
        {shape}
      </g>
    ) : (
      shape
    );
  };

  const renderShapeInner = (s: VectorStroke) => {
    const sw = widthPx(s);
    if (s.tool === 'rect' && s.points.length >= 2) {
      const p0 = s.points[0]!;
      const p1 = s.points[1]!;
      const sx0 = toScreenX(p0[0]);
      const sy0 = toScreenY(p0[1]);
      const sx1 = toScreenX(p1[0]);
      const sy1 = toScreenY(p1[1]);
      return (
        <rect
          key={s.id}
          x={Math.min(sx0, sx1)}
          y={Math.min(sy0, sy1)}
          width={Math.abs(sx1 - sx0)}
          height={Math.abs(sy1 - sy0)}
          stroke={s.color}
          strokeWidth={sw}
          fill="none"
        />
      );
    }
    if (s.tool === 'ellipse' && s.points.length >= 2) {
      const p0 = s.points[0]!;
      const p1 = s.points[1]!;
      const sx0 = toScreenX(p0[0]);
      const sy0 = toScreenY(p0[1]);
      const sx1 = toScreenX(p1[0]);
      const sy1 = toScreenY(p1[1]);
      return (
        <ellipse
          key={s.id}
          cx={(sx0 + sx1) / 2}
          cy={(sy0 + sy1) / 2}
          rx={Math.abs(sx1 - sx0) * 0.5}
          ry={Math.abs(sy1 - sy0) * 0.5}
          stroke={s.color}
          strokeWidth={sw}
          fill="none"
        />
      );
    }
    if (s.unit === 'image') {
      const screenPts = s.points.map(([ix, iy]) => [toScreenX(ix), toScreenY(iy)] as [number, number]);
      const closed = s.tool === 'closed';
      return (
        <path
          key={s.id}
          d={smoothPathD(screenPts, closed)}
          stroke={s.color}
          strokeWidth={sw}
          fill={closed && s.closedFill ? s.color : 'none'}
          fillOpacity={closed && s.closedFill ? 0.2 : 0}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      );
    }
    const ptsAttr = s.points
      .map(([ix, iy]) => `${toScreenX(ix).toFixed(1)},${toScreenY(iy).toFixed(1)}`)
      .join(' ');
    if (s.tool === 'closed') {
      return (
        <polygon
          key={s.id}
          points={ptsAttr}
          stroke={s.color}
          strokeWidth={sw}
          fill={s.closedFill ? s.color : 'none'}
          fillOpacity={s.closedFill ? 0.2 : 0}
          strokeLinejoin="round"
        />
      );
    }
    return (
      <polyline
        key={s.id}
        points={ptsAttr}
        stroke={s.color}
        strokeWidth={sw}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    );
  };

  /** Screen position for an annotation's number badge: its top-most point. */
  const badgeAnchor = (list: ReadonlyArray<VectorStroke>): [number, number] | null => {
    let best: [number, number] | null = null;
    for (const s of list) {
      for (const [ix, iy] of s.points) {
        const sx = toScreenX(ix);
        const sy = toScreenY(iy);
        if (!best || sy < best[1]) best = [sx, sy];
      }
    }
    return best;
  };

  const renderBadge = (annId: string, list: ReadonlyArray<VectorStroke>) => {
    const n = annNumbers.get(annId);
    const at = badgeAnchor(list);
    if (n === undefined || !at) return null;
    const label = String(n);
    const w = 8 + label.length * 7;
    let x = Math.max(2, Math.min(viewportWidth - w - 2, at[0] - w / 2));
    const y = Math.max(2, at[1] - 22);
    // Badges of annotations drawn in the same spot are laid out side by side.
    while (placedBadges.some((b) => x < b.x + b.w + 2 && x + w + 2 > b.x && Math.abs(y - b.y) < 16)) {
      x += w + 2;
    }
    placedBadges.push({ x, y, w });
    return (
      <g
        key={`badge-${annId}`}
        className="org-anno2d__badge"
        data-selected={selectedAnnotationId === annId ? 'true' : undefined}
        role="button"
        aria-label={`Annotation ${label}`}
        onPointerDown={(e) => {
          e.stopPropagation();
          setSelectedAnnotationId(selectedAnnotationId === annId ? null : annId);
        }}
      >
        <rect x={x} y={y} width={w} height={16} />
        <text x={x + w / 2} y={y + 12}>
          {label}
        </text>
      </g>
    );
  };

  const placedBadges: Array<{ x: number; y: number; w: number }> = [];
  const visibleSaved = savedList.filter(
    (ann) => ann.kind === '2d' && ann.id !== activeAnnId && isAnnVisibleAtFrame(ann, currentFrame),
  );
  const annGroupState = (id: string) =>
    selectedAnnotationId === null ? undefined : selectedAnnotationId === id ? 'selected' : 'dim';

  return (
    <>
      <svg
        data-ui="annotation-layer-2d"
        data-coord-space={coordSpace}
        data-interactive={interactive ? 'true' : 'false'}
        className="org-anno2d__svg"
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerEnd}
        onPointerCancel={handlePointerEnd}
        onLostPointerCapture={handlePointerEnd}
        onPointerLeave={() => setHoverPt(null)}
        onContextMenu={(e) => {
          if (drawingPointerRef.current !== null) e.preventDefault();
        }}
      >
        {showAnnotations &&
          visibleSaved.map((ann) => (
            <g key={ann.id} className="org-anno2d__ann" data-state={annGroupState(ann.id)}>
              {((ann.vector_json as unknown as VectorStroke[]) ?? []).map(renderShape)}
            </g>
          ))}
        {showAnnotations &&
          isTimeBased &&
          ghostNeighbors &&
          savedList
            .filter(
              (ann) =>
                ann.kind === '2d' &&
                ann.id !== activeAnnId &&
                !isAnnVisibleAtFrame(ann, currentFrame),
            )
            .map((ann) => (
              <g key={`ghost-${ann.id}`} opacity={0.3}>
                {((ann.vector_json as unknown as VectorStroke[]) ?? []).map(renderShape)}
              </g>
            ))}
        {showAnnotations && (
          <g
            className="org-anno2d__ann"
            data-state={activeAnnId ? annGroupState(activeAnnId) : undefined}
          >
            {strokes.map(renderShape)}
          </g>
        )}
        {draftStroke && renderShape(draftStroke)}
        {showAnnotations &&
          visibleSaved.map((ann) =>
            renderBadge(ann.id, (ann.vector_json as unknown as VectorStroke[]) ?? []),
          )}
        {showAnnotations && activeAnnId && renderBadge(activeAnnId, strokes)}
        {interactive && isDrawTool && hoverPt && !draftStroke && (
          <circle
            className="org-anno2d__cursor"
            cx={hoverPt[0]}
            cy={hoverPt[1]}
            r={Math.max(1, (strokeSize * zoom) / 2)}
          />
        )}
      </svg>
      <canvas ref={laserCanvasRef} className="org-anno2d__laser" />
    </>
  );
}
