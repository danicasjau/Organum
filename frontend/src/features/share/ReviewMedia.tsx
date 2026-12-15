import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { Badge, Banner, Button, ColorSwatch, Text } from '../../components/ui';
import {
  errorText,
  type ReviewStroke,
  type ShareComment,
  type ShareItem,
} from '../../lib/api/v04';
import { smoothPathD, smoothStroke, type Pt } from '../viewer/annotationGeometry';

/** Colours a reviewer can draw with. */
export const REVIEW_PEN_COLORS = ['#e5484d', '#f5d90a', '#46a758', '#0091ff', '#ffffff'] as const;

export interface PenSettings {
  color: string;
  /** Screen pixels; stored in media pixels so the drawing scales with the picture. */
  size: number;
}

type Dims = { w: number; h: number };

/** Strokes over a picture, in its own pixels; draws a new stroke when `pen` is set. */
function StrokeOverlay({
  dims,
  strokes,
  pen,
  onStroke,
}: {
  dims: Dims;
  strokes: readonly ReviewStroke[];
  pen: PenSettings | null;
  onStroke?: (s: ReviewStroke) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [draft, setDraft] = useState<Pt[] | null>(null);
  const toLocal = (e: ReactPointerEvent): Pt | null => {
    const el = svg.current;
    const m = el?.getScreenCTM();
    if (!el || !m) return null;
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    return [p.x, p.y];
  };
  const unitsPerPx = () => {
    const r = svg.current?.getBoundingClientRect();
    return r && r.width > 0 ? dims.w / r.width : 1;
  };
  const finish = () => {
    if (draft && draft.length > 1 && pen && onStroke) {
      const k = unitsPerPx();
      onStroke({
        id: crypto.randomUUID(),
        tool: 'free',
        color: pen.color,
        size: Math.round(pen.size * k * 100) / 100,
        unit: 'image',
        points: smoothStroke(draft, k),
      });
    }
    setDraft(null);
  };
  return (
    <svg
      ref={svg}
      className="org-rmedia__overlay"
      data-drawing={pen ? 'true' : undefined}
      viewBox={`0 0 ${dims.w} ${dims.h}`}
      preserveAspectRatio="none"
      aria-hidden={pen ? undefined : 'true'}
      aria-label={pen ? 'Drawing area' : undefined}
      onPointerDown={(e) => {
        if (!pen || e.button !== 0) return;
        const p = toLocal(e);
        if (!p) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDraft([p]);
      }}
      onPointerMove={(e) => {
        if (!draft) return;
        const p = toLocal(e);
        if (p) setDraft((d) => (d ? [...d, p] : d));
      }}
      onPointerUp={finish}
      onPointerCancel={() => setDraft(null)}
    >
      {strokes.map((s) => (
        <path
          key={s.id}
          d={smoothPathD(s.points, s.tool === 'closed')}
          stroke={s.color}
          strokeWidth={s.size}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ))}
      {draft && pen && (
        <path
          d={smoothPathD(draft)}
          stroke={pen.color}
          strokeWidth={pen.size * unitsPerPx()}
          fill="none"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

function PdfCanvas({
  url,
  page,
  onPage,
  strokes,
  pen,
  onStroke,
}: {
  url: string;
  page: number;
  onPage: (n: number) => void;
  strokes: readonly ReviewStroke[];
  pen: PenSettings | null;
  onStroke?: (s: ReviewStroke) => void;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [count, setCount] = useState(0);
  const [dims, setDims] = useState<Dims | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    let stale = false;
    let cleanup: (() => void) | undefined;
    void (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL(
          'pdfjs-dist/build/pdf.worker.min.mjs',
          import.meta.url,
        ).toString();
        const doc = await pdfjs.getDocument({ url, withCredentials: true }).promise;
        cleanup = () => void doc.destroy();
        if (stale) return cleanup();
        setCount(doc.numPages);
        const p = await doc.getPage(page);
        const viewport = p.getViewport({ scale: 1.4 });
        const el = canvas.current;
        const ctx = el?.getContext('2d');
        if (!el || !ctx || stale) return;
        el.width = viewport.width;
        el.height = viewport.height;
        setDims({ w: viewport.width, h: viewport.height });
        await p.render({ canvasContext: ctx, canvas: el, viewport }).promise;
      } catch (e) {
        if (!stale) setError(errorText(e));
      }
    })();
    return () => {
      stale = true;
      cleanup?.();
    };
  }, [url, page]);
  if (error) return <Banner severity="danger">{error}</Banner>;
  return (
    <>
      <div className="org-xpage__bar">
        <Button size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Previous page
        </Button>
        <Text>
          {page} / {count || '…'}
        </Text>
        <Button size="sm" disabled={page >= count} onClick={() => onPage(page + 1)}>
          Next page
        </Button>
      </div>
      <div className="org-rmedia">
        <canvas ref={canvas} className="org-review-media" />
        {dims && <StrokeOverlay dims={dims} strokes={strokes} pen={pen} onStroke={onStroke} />}
      </div>
    </>
  );
}

function TextItem({ url }: { url: string }) {
  const [text, setText] = useState('');
  useEffect(() => {
    let stale = false;
    fetch(url, { credentials: 'include' })
      .then((r) => (r.ok ? r.text() : 'This file cannot be shown.'))
      .then((t) => !stale && setText(t))
      .catch(() => !stale && setText('This file cannot be shown.'));
    return () => {
      stale = true;
    };
  }, [url]);
  return <pre className="org-review-text">{text}</pre>;
}

/** True for items a reviewer can draw on (pictures, video frames, PDF pages, 3D previews). */
export function canDrawOn(kind: ShareItem['kind']): boolean {
  return kind === 'image' || kind === 'video' || kind === 'pdf' || kind === 'preview';
}

/**
 * One review item with its drawings. `url` is the playable or full file, `previewUrl` the still
 * picture shown for files a browser cannot open (3D, EXR, sequences).
 */
export function ReviewMedia({
  kind,
  url,
  previewUrl,
  title,
  video,
  page,
  onPage,
  strokes,
  pen,
  onStroke,
}: {
  kind: ShareItem['kind'];
  url: string;
  previewUrl: string;
  title: string;
  video?: React.RefObject<HTMLVideoElement | null>;
  page: number;
  onPage: (n: number) => void;
  strokes: readonly ReviewStroke[];
  pen: PenSettings | null;
  onStroke?: (s: ReviewStroke) => void;
}) {
  const [dims, setDims] = useState<Dims | null>(null);
  useEffect(() => setDims(null), [url, kind]);
  const overlay = dims && (
    <StrokeOverlay dims={dims} strokes={strokes} pen={pen} onStroke={onStroke} />
  );
  switch (kind) {
    case 'video':
      return (
        <div className="org-rmedia">
          <video
            ref={video}
            className="org-review-media"
            src={url}
            controls={!pen}
            onLoadedMetadata={(e) =>
              setDims({ w: e.currentTarget.videoWidth || 1, h: e.currentTarget.videoHeight || 1 })
            }
          />
          {overlay}
        </div>
      );
    case 'audio':
      return <audio src={url} controls />;
    case 'pdf':
      return (
        <PdfCanvas
          url={url}
          page={page}
          onPage={onPage}
          strokes={strokes}
          pen={pen}
          onStroke={onStroke}
        />
      );
    case 'text':
      return <TextItem url={url} />;
    default:
      return (
        <div className="org-rmedia">
          <img
            className="org-review-media"
            src={kind === 'image' ? url : previewUrl}
            alt={title}
            draggable={false}
            onLoad={(e) =>
              setDims({ w: e.currentTarget.naturalWidth || 1, h: e.currentTarget.naturalHeight || 1 })
            }
          />
          {overlay}
        </div>
      );
  }
}

/** Pen colour swatches, clear, and the draw toggle. */
export function PenBar({
  drawing,
  onToggle,
  color,
  onColor,
  pending,
  onClear,
}: {
  drawing: boolean;
  onToggle: () => void;
  color: string;
  onColor: (c: string) => void;
  pending: number;
  onClear: () => void;
}) {
  return (
    <div className="org-xpage__bar" role="toolbar" aria-label="Drawing">
      <Button size="sm" variant={drawing ? 'primary' : 'default'} aria-pressed={drawing} onClick={onToggle}>
        {drawing ? 'Drawing — click to stop' : 'Draw'}
      </Button>
      {drawing &&
        REVIEW_PEN_COLORS.map((c) => (
          <ColorSwatch
            key={c}
            color={c}
            shape="circle"
            selected={c === color}
            ariaLabel={`Pen colour ${c}`}
            onClick={() => onColor(c)}
          />
        ))}
      {pending > 0 && (
        <>
          <Text size="sm" variant="muted">
            {pending} stroke{pending === 1 ? '' : 's'} — sent with your comment
          </Text>
          <Button size="sm" onClick={onClear}>
            Clear drawing
          </Button>
        </>
      )}
    </div>
  );
}

export const stamp = (s: number) =>
  `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

/** One comment; clicking it shows its drawing and jumps to its time or page. */
export function ReviewCommentCard({
  comment,
  selected,
  onShow,
  extra,
}: {
  comment: ShareComment;
  selected: boolean;
  onShow: () => void;
  extra?: React.ReactNode;
}) {
  return (
    <div className="org-review-comment" data-selected={selected ? 'true' : undefined}>
      <button
        type="button"
        className="org-review-comment__show"
        aria-pressed={selected}
        title="Show on screen"
        onClick={onShow}
      >
        <span className="org-review-comment__head">
          <strong>{comment.author}</strong>
          {comment.guest && <Badge tone="info">Guest</Badge>}
          {comment.time_sec !== null && <Badge tone="neutral">{stamp(comment.time_sec)}</Badge>}
          {comment.page !== null && <Badge tone="neutral">page {comment.page}</Badge>}
          {comment.drawing.length > 0 && <Badge tone="accent">drawing</Badge>}
          {comment.imported && <Badge tone="success">in task</Badge>}
        </span>
        <Text>{comment.body}</Text>
      </button>
      {extra}
    </div>
  );
}
