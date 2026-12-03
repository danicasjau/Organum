import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef } from 'react';
import { Icon } from '../../components/ui';
import { apiClient, isScenefilePreviewId } from '../../lib/api/client';
import { useProjectStore } from '../project/projectStore';
import { jumpToAnnotation, orderedAnnotations } from './annotationGeometry';
import { useViewerStore, type PerFileViewerState } from './viewerStore';
import './AnnotationNavigator.css';

export interface AnnotationNavigatorProps {
  fileId: string | null;
  onUpdateState?: (patch: Partial<PerFileViewerState>) => void;
}

/**
 * Status-bar stepper "‹ #3 / 7 ›": walks the current file's numbered
 * annotations, selects each one (highlighted in the viewer and the inspector)
 * and jumps to its frame / camera. Shortcuts: , previous · . next.
 */
export function AnnotationNavigator({ fileId, onUpdateState }: AnnotationNavigatorProps) {
  const activeProjectUuid = useProjectStore((s) => s.activeProjectUuid);
  const selectedId = useViewerStore((s) => s.selectedAnnotationId);
  const setSelectedId = useViewerStore((s) => s.setSelectedAnnotationId);
  const { data = [] } = useQuery({
    queryKey: ['annotations', activeProjectUuid, fileId],
    queryFn: () => apiClient.listAnnotations(fileId!, activeProjectUuid),
    enabled: Boolean(activeProjectUuid && fileId && !isScenefilePreviewId(fileId)),
  });
  const ordered = useMemo(() => orderedAnnotations(data), [data]);
  const idx = ordered.findIndex((a) => a.id === selectedId);
  const total = ordered.length;

  const step = (dir: 1 | -1) => {
    if (total === 0) return;
    const nextIdx = idx < 0 ? (dir === 1 ? 0 : total - 1) : (idx + dir + total) % total;
    const ann = ordered[nextIdx]!;
    setSelectedId(ann.id);
    jumpToAnnotation(ann, onUpdateState);
  };
  const stepRef = useRef(step);
  stepRef.current = step;

  // Selection belongs to one file: clear it when the file changes.
  useEffect(() => {
    setSelectedId(null);
  }, [fileId, setSelectedId]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tag = document.activeElement?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === ',') stepRef.current(-1);
      else if (e.key === '.') stepRef.current(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [stepRef]);

  if (!fileId) return null;

  return (
    <div className="org-annnav" role="group" aria-label="Annotation navigation">
      <button
        type="button"
        className="org-annnav__btn"
        aria-label="Previous annotation"
        title="Previous annotation (,)"
        disabled={total === 0}
        onClick={() => step(-1)}
      >
        <Icon name="chevron-left" size="sm" />
      </button>
      <span className="org-annnav__label" data-active={idx >= 0 ? 'true' : undefined}>
        {total === 0
          ? 'No notes'
          : idx >= 0
            ? `#${idx + 1} / ${total}`
            : `${total} note${total === 1 ? '' : 's'}`}
      </span>
      <button
        type="button"
        className="org-annnav__btn"
        aria-label="Next annotation"
        title="Next annotation (.)"
        disabled={total === 0}
        onClick={() => step(1)}
      >
        <Icon name="chevron-right" size="sm" />
      </button>
    </div>
  );
}
