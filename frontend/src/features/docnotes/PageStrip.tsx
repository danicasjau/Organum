import type { PDFDocumentProxy } from 'pdfjs-dist/types/src/display/api';
import { useEffect, useRef, useState } from 'react';
import { Button, Icon, Text } from '../../components/ui';
import './docnotes.css';

const THUMB = 72;

/** Page thumbnail, drawn only once it scrolls into view. */
function PageThumb({
  doc,
  page,
  selected,
  onPick,
}: {
  doc: PDFDocumentProxy;
  page: number;
  selected: boolean;
  onPick: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setNear(true);
    });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (selected) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [selected]);

  useEffect(() => {
    if (!near) return;
    let stale = false;
    let task: { cancel: () => void; promise: Promise<void> } | null = null;
    void (async () => {
      try {
        const p = await doc.getPage(page);
        const base = p.getViewport({ scale: 1 });
        const viewport = p.getViewport({ scale: THUMB / Math.max(base.width, base.height) });
        const el = canvas.current;
        const ctx = el?.getContext('2d');
        if (stale || !el || !ctx) return;
        el.width = Math.max(1, Math.round(viewport.width));
        el.height = Math.max(1, Math.round(viewport.height));
        task = p.render({ canvasContext: ctx, canvas: el, viewport });
        await task.promise;
      } catch {
        // Cancelled, or the document was closed: the page number is still shown.
      }
    })();
    return () => {
      stale = true;
      task?.cancel();
    };
  }, [near, doc, page]);

  return (
    <button
      ref={ref}
      type="button"
      className="org-pagestrip__page"
      aria-label={`Page ${page}`}
      aria-current={selected ? 'page' : undefined}
      onClick={onPick}
    >
      <canvas ref={canvas} aria-hidden="true" />
      <span>{page}</span>
    </button>
  );
}

/** Bottom page bar, in the same place as the layer strip of an EXR. */
export function PageStrip({
  doc,
  page,
  count,
  onPage,
}: {
  doc: PDFDocumentProxy | null;
  page: number;
  count: number;
  onPage: (page: number) => void;
}) {
  return (
    <div className="org-pagestrip" data-ui="page-strip" role="group" aria-label="Pages">
      <Button
        size="sm"
        variant="icon"
        aria-label="Previous page"
        disabled={page <= 1}
        onClick={() => onPage(page - 1)}
      >
        <Icon name="chevron-left" size="lg" />
      </Button>
      <div className="org-pagestrip__pages">
        {doc &&
          Array.from({ length: count }, (_, i) => (
            <PageThumb
              key={i}
              doc={doc}
              page={i + 1}
              selected={page === i + 1}
              onPick={() => onPage(i + 1)}
            />
          ))}
      </div>
      <Text size="sm" variant="mono">
        {page} / {count || '-'}
      </Text>
      <Button
        size="sm"
        variant="icon"
        aria-label="Next page"
        disabled={page >= count}
        onClick={() => onPage(page + 1)}
      >
        <Icon name="chevron-right" size="lg" />
      </Button>
    </div>
  );
}
