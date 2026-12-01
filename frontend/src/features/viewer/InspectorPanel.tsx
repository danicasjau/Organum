import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  ContextMenu,
  Histogram,
  Icon,
  Panel,
  ScrollArea,
  SearchField,
  SegmentedControl,
  Stack,
  Table,
  Text,
  TextArea,
  Tree,
  useToast,
  type IconName,
  type TableColumn,
  type TreeNode,
} from '../../components/ui';
import {
  apiClient,
  isScenefilePreviewId,
  type AnnotationOut,
  type ClientTaskCommentOut,
  type EntityOut,
  type FileSummaryOut,
  type InspectionDocument,
  type TaskCommentOut,
} from '../../lib/api/client';
import { jumpToAnnotation, numberAnnotations } from './annotationGeometry';
import { useAuthStore } from '../auth/authStore';
import { useProjectStore } from '../project/projectStore';
import { hasLayerStripContent } from './LayerStrip';
import { useViewerStore, type CameraPose, type PerFileViewerState } from './viewerStore';
import './InspectorPanel.css';
import { v04, type DocNote, type ShareComment } from '../../lib/api/v04';
import { DocNoteMessage, GuestMessage, useDocNotes } from '../docnotes/DocNotes';
import { isDocument, noteAnchor, showNote, useDocNoteStore } from '../docnotes/docNoteStore';
import { columnName } from '../docnotes/SheetViewer';

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function toSceneTreeNodes(raw: Array<Record<string, unknown>>): TreeNode[] {
  return raw.map((r, idx) => {
    const typeLabel = String(r.type ?? 'Node');
    const pathStr = String(r.path ?? r.id ?? idx);
    const kindStr = r.kind ? ` | kind=${String(r.kind)}` : '';
    const visStr = r.visible === false ? ' | hidden' : '';
    const icon: IconName =
      typeLabel === 'Mesh'
        ? 'box3d'
        : typeLabel === 'Material' || typeLabel === 'Shader'
          ? 'sliders'
          : 'folder';
    return {
      id: String(r.id ?? r.path ?? idx),
      label: String(r.name ?? r.path ?? `Item ${idx}`),
      icon,
      tooltip: `${pathStr} (${typeLabel}${kindStr}${visStr})`,
      badge: <Badge tone={typeLabel === 'Mesh' ? 'accent' : 'neutral'}>{typeLabel}</Badge>,
      children: Array.isArray(r.children)
        ? toSceneTreeNodes(r.children as Array<Record<string, unknown>>)
        : undefined,
    };
  });
}

function collectAllNodeIds(nodes: ReadonlyArray<TreeNode>): string[] {
  const ids: string[] = [];
  const walk = (list: ReadonlyArray<TreeNode>) => {
    for (const n of list) {
      if (n.children && n.children.length > 0) {
        ids.push(n.id);
        walk(n.children);
      }
    }
  };
  walk(nodes);
  return ids;
}

const INFO_COLS: TableColumn[] = [
  { key: 'field', header: 'Property' },
  { key: 'value', header: 'Value', mono: true },
];

function formatAnnotationDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

type InspectorView = 'annotations' | 'structure';

type FeedItem =
  | { kind: 'ann'; at: string; ann: AnnotationOut }
  | { kind: 'comment'; at: string; c: TaskCommentOut | ClientTaskCommentOut }
  | { kind: 'doc'; at: string; note: DocNote }
  | { kind: 'guest'; at: string; g: ShareComment };

const STREAM_COLS: TableColumn[] = [
  { key: 'type', header: 'Type' },
  { key: 'codec', header: 'Codec', mono: true },
  { key: 'detail', header: 'Details', mono: true },
];

export interface InspectorPanelProps {
  file: FileSummaryOut | null;
  inspection: InspectionDocument | null;
  selectedEntity?: EntityOut | null;
  selectedTaskId?: string | null;
  viewerState: PerFileViewerState;
  onUpdateState: (patch: Partial<PerFileViewerState>) => void;
  noteDraft: string;
  onNoteDraftChange: (note: string) => void;
}

export function InspectorPanel({
  file,
  inspection,
  selectedTaskId = null,
  viewerState,
  onUpdateState,
  noteDraft,
  onNoteDraftChange,
}: InspectorPanelProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const auth = useAuthStore((s) => s.auth);
  const isClientRole = auth?.user.role_name === 'client';
  const activeProjectUuid = useProjectStore((s) => s.activeProjectUuid);
  const [metaQuery, setMetaQuery] = useState('');
  const [scopesOpen, setScopesOpen] = useState(true);
  const imageHistogram = useViewerStore((s) => s.imageHistogram);

  const isPreview = isScenefilePreviewId(file?.id);
  const { data: annotations = [] } = useQuery({
    queryKey: ['annotations', activeProjectUuid, file?.id],
    queryFn: () => apiClient.listAnnotations(file!.id, activeProjectUuid),
    enabled: Boolean(activeProjectUuid && file && !isPreview),
  });
  const { data: taskComments = [] } = useQuery({
    queryKey: ['task-comments', activeProjectUuid, selectedTaskId],
    queryFn: () => apiClient.listTaskComments(selectedTaskId!, activeProjectUuid),
    enabled: Boolean(activeProjectUuid && selectedTaskId && file && !isPreview),
  });
  const selectedAnnotationId = useViewerStore((s) => s.selectedAnnotationId);
  const setSelectedAnnotationId = useViewerStore((s) => s.setSelectedAnnotationId);
  const [view, setView] = useState<InspectorView>(() => {
    try {
      return localStorage.getItem('organum.inspectorView') === 'structure' ? 'structure' : 'annotations';
    } catch {
      return 'annotations';
    }
  });
  useEffect(() => {
    try {
      localStorage.setItem('organum.inspectorView', view);
    } catch {
      // ignore storage access issues
    }
  }, [view]);
  const [composeMode, setComposeMode] = useState<'annotation' | 'comment'>('annotation');
  const isDoc = isDocument(file);
  const doc = useDocNotes(file?.id ?? '', isDoc);
  const docSelected = useDocNoteStore((st) => st.selected);
  const feedRef = useRef<HTMLDivElement>(null);
  const feedCount = annotations.length + taskComments.length;

  // Keep the chat pinned to the newest message, like a messenger.
  useEffect(() => {
    const el = feedRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [feedCount, file?.id, view]);

  // Selecting an annotation (canvas badge, prev/next) scrolls it into view.
  useEffect(() => {
    if (!selectedAnnotationId || view !== 'annotations') return;
    const el = feedRef.current?.querySelector<HTMLElement>(
      `[data-ann-id="${CSS.escape(selectedAnnotationId)}"]`,
    );
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedAnnotationId, view]);

  const infoRows = useMemo(() => {
    if (!file) return [];
    const summary = inspection?.summary ?? {};
    const rows = [
      { field: 'Filename', value: file.filename },
      { field: 'Path', value: file.relative_path },
      { field: 'Format', value: `${file.detected_format.toUpperCase()} (${file.media_kind})` },
      { field: 'Size', value: formatBytes(file.size) },
      { field: 'SHA-256', value: `${file.sha256.slice(0, 16)}...` },
      { field: 'Handler', value: String(summary.handler_id ?? '-') },
    ];
    if (summary.width && summary.height) {
      rows.push({ field: 'Dimensions', value: `${summary.width} × ${summary.height}` });
    }
    if (summary.fps) {
      rows.push({ field: 'FPS', value: String(summary.fps) });
    }
    if (summary.duration_seconds !== undefined && summary.duration_seconds !== null) {
      rows.push({ field: 'Duration', value: `${Number(summary.duration_seconds).toFixed(2)}s` });
    }
    if (summary.triangles !== undefined) {
      rows.push({ field: 'Triangles', value: String(summary.triangles) });
      rows.push({ field: 'Vertices', value: String(summary.vertices ?? 0) });
    }
    if (summary.upAxis) {
      rows.push({
        field: 'Stage Units',
        value: `Up=${summary.upAxis} (${summary.metersPerUnit ?? 1} m/u)`,
      });
    }
    if (summary.colorspace) {
      rows.push({
        field: 'Colorspace',
        value: file.colorspace_override
          ? `${file.colorspace_override} (override)`
          : String(summary.colorspace),
      });
    }
    return rows;
  }, [file, inspection]);

  const metaRows = useMemo(() => {
    const meta = inspection?.metadata ?? {};
    return Object.entries(meta).map(([k, v]) => ({
      key: k,
      value: typeof v === 'object' ? JSON.stringify(v) : String(v),
    }));
  }, [inspection]);

  // File identity + every metadata key in one grid (searchable).
  const fileFacts = useMemo(() => {
    const q = metaQuery.trim().toLowerCase();
    const all = [...infoRows, ...metaRows.map((m) => ({ field: m.key, value: m.value }))];
    return q
      ? all.filter((r) => r.field.toLowerCase().includes(q) || r.value.toLowerCase().includes(q))
      : all;
  }, [infoRows, metaRows, metaQuery]);

  const sceneNodes = useMemo(
    () => toSceneTreeNodes((inspection?.tree ?? []) as Array<Record<string, unknown>>),
    [inspection?.tree],
  );
  const expandedSceneIds = useMemo(() => collectAllNodeIds(sceneNodes), [sceneNodes]);

  if (!file || !inspection) {
    return (
      <Panel title="Inspector" className="org-inspector-panel">
        <div className="org-inspector__empty">
          <Text variant="muted">Select a file to see its annotations and structure.</Text>
          <Text size="sm" variant="muted">
            Right-click an entity or a task and choose “Show …” to open its details.
          </Text>
        </div>
      </Panel>
    );
  }

  const aovs = inspection.aovs ?? [];
  const layers = inspection.layers ?? [];
  const streams = inspection.streams ?? [];
  const showLayerStripLink = hasLayerStripContent(file, inspection);
  const meta = (inspection.metadata ?? {}) as Record<string, unknown>;
  const textures = Array.isArray(meta.textures)
    ? (meta.textures as Array<{ index: number; name: string; mime?: string }>)
    : [];
  const materials = Array.isArray(meta.materials)
    ? (meta.materials as Array<{ name: string }>)
    : [];
  const variants = Array.isArray(meta.variants)
    ? (meta.variants as Array<{ prim: string; set: string; selected: string; options: string[] }>)
    : [];
  const layerStack = Array.isArray(meta.layerStack) ? (meta.layerStack as string[]) : [];
  const timelineClips = Array.isArray(meta.clips)
    ? (meta.clips as Array<{
        name: string;
        track?: string;
        start_frame?: number;
        duration_frames?: number;
      }>)
    : [];
  const txMips = Array.isArray(meta.mips)
    ? (meta.mips as Array<{ level: number; width: number; height: number }>)
    : [];
  const docPages = Array.isArray(meta.pages)
    ? (meta.pages as Array<{ index: number; label: string; width: number; height: number }>)
    : [];
  const dataCols = Array.isArray(meta.columns)
    ? (meta.columns as Array<{ name: string; type: string }>)
    : [];
  const animFrames = Number(inspection.summary?.frame_count ?? 1);

  const streamRows = streams.map((s) => ({
    type: String(s.type ?? '-'),
    codec: String(s.codec ?? '-'),
    detail:
      s.type === 'video'
        ? `${String(s.width ?? '?')}×${String(s.height ?? '?')} @ ${String(s.fps ?? '?')}fps`
        : s.type === 'audio'
          ? `${String(s.sample_rate ?? '?')}Hz ${String(s.channels ?? '?')}ch`
          : String(s.language ?? '-'),
  }));

  const hasTimeline = Boolean(
    file.is_sequence || file.media_kind === 'video' || inspection.capabilities?.time_based,
  );

  const submitAnnotation = async () => {
    if (doc.enabled) {
      const text = noteDraft.trim();
      if (!text) return;
      const pos = useDocNoteStore.getState();
      const anchor = noteAnchor(file.filename, pos);
      if (typeof anchor === 'string') {
        toast.push('warning', anchor);
        return;
      }
      const ok = await doc.run(async () => {
        const made = await v04.addNote(doc.project, file.id, {
          ...anchor,
          text,
          color: pos.color,
          visibility: pos.isPrivate ? 'private' : 'project',
        });
        pos.set({ selected: made.id });
      });
      if (ok) onNoteDraftChange('');
      return;
    }
    const ev = new CustomEvent('organum:submit-annotation', { detail: { handled: false } });
    window.dispatchEvent(ev);
    if (!ev.detail.handled && noteDraft.trim()) {
      await apiClient.createAnnotation(file.id, {
        kind: inspection.kind === 'audio' ? 'audio' : '2d',
        note_text: noteDraft.trim(),
        vector_json: [],
      });
      await queryClient.refetchQueries({
        queryKey: ['annotations', activeProjectUuid, file.id],
      });
      onNoteDraftChange('');
    }
  };

  const exportAnnotationsJson = () => {
    const blob = new Blob([JSON.stringify(annotations, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${file.filename}.annotations.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const hasStructureContent =
    (inspection.kind === 'scene3d' &&
      (sceneNodes.length > 0 ||
        variants.length > 0 ||
        layerStack.length > 0 ||
        materials.length > 0 ||
        textures.length > 0)) ||
    streamRows.length > 0 ||
    timelineClips.length > 0 ||
    txMips.length > 1 ||
    docPages.length > 0 ||
    dataCols.length > 0 ||
    showLayerStripLink ||
    Boolean(imageHistogram);

  const annNumbers = numberAnnotations(annotations);
  const fileComments = taskComments.filter((c) => c.file_id === file.id);
  const docRoots = doc.notes.filter((n) => !n.parent_id);
  const feed: FeedItem[] = [
    ...annotations.map((ann) => ({ kind: 'ann' as const, at: ann.created_at, ann })),
    ...fileComments.map((c) => ({ kind: 'comment' as const, at: c.created_at, c })),
    ...docRoots.map((note) => ({ kind: 'doc' as const, at: note.created_at, note })),
    ...doc.guest.map((g) => ({ kind: 'guest' as const, at: g.created_at, g })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  // Documents have one kind of message only: notes on the page or cell.
  const canComment = Boolean(selectedTaskId) && !isPreview && !doc.enabled;
  const sendMode: 'annotation' | 'comment' = canComment ? composeMode : 'annotation';

  const postComment = async () => {
    if (!selectedTaskId || !noteDraft.trim()) return;
    try {
      await apiClient.createTaskComment(
        selectedTaskId,
        {
          body: noteDraft.trim(),
          kind: 'media',
          visibility: isClientRole ? 'client' : 'internal',
          file_id: file.id,
          annotation_id: selectedAnnotationId ?? null,
          frame: hasTimeline ? viewerState.currentFrame : null,
        },
        activeProjectUuid,
      );
      onNoteDraftChange('');
      await queryClient.invalidateQueries({
        queryKey: ['task-comments', activeProjectUuid, selectedTaskId],
      });
      await queryClient.invalidateQueries({ queryKey: ['task', activeProjectUuid, selectedTaskId] });
    } catch (err) {
      toast.push('danger', err instanceof Error ? err.message : 'Failed to post comment');
    }
  };

  const send = () => void (sendMode === 'comment' ? postComment() : submitAnnotation());

  const renderAnnotationMsg = (ann: AnnotationOut) => {
    const n = annNumbers.get(ann.id) ?? 0;
    const camPose = ann.camera_json as unknown as CameraPose | null;
    const hasFrame = ann.frame_in !== null && ann.frame_in !== undefined;
    const canJump = Boolean(camPose) || hasFrame;
    const strokes = (ann.vector_json ?? []).length;
    const authorLabel = ann.author_full_name || ann.author_username || 'Unknown user';
    const mine = Boolean(auth && ann.author_id === auth.user.id);
    const selected = selectedAnnotationId === ann.id;
    const jump = () => jumpToAnnotation(ann, onUpdateState);
    const postToTask = async () => {
      if (!selectedTaskId) return;
      try {
        await apiClient.createTaskComment(
          selectedTaskId,
          {
            body: ann.note_text?.trim() || `Media annotation #${n} (${ann.kind.toUpperCase()})`,
            kind: 'media',
            visibility: isClientRole ? 'client' : 'internal',
            file_id: file.id,
            annotation_id: ann.id,
            frame: ann.frame_in ?? null,
          },
          activeProjectUuid,
        );
        await queryClient.invalidateQueries({
          queryKey: ['task-comments', activeProjectUuid, selectedTaskId],
        });
        await queryClient.invalidateQueries({
          queryKey: ['task', activeProjectUuid, selectedTaskId],
        });
        toast.push('success', `Posted annotation #${n} to task thread`);
      } catch (err) {
        toast.push('danger', err instanceof Error ? err.message : 'Failed to post to task');
      }
    };
    return (
      <ContextMenu
        key={ann.id}
        items={[
          ...(canJump ? [{ id: 'jump', label: 'Jump to Annotation', onSelect: jump }] : []),
          ...(selectedTaskId && !isPreview
            ? [{ id: 'post', label: 'Post to Task Thread', onSelect: () => void postToTask() }]
            : []),
          { id: 'export', label: 'Export All as JSON', onSelect: exportAnnotationsJson },
          { id: 'sep', label: '', separator: true },
          {
            id: 'delete',
            label: 'Delete Annotation',
            onSelect: async () => {
              await apiClient.deleteAnnotation(file.id, ann.id);
              if (selected) setSelectedAnnotationId(null);
              await queryClient.invalidateQueries({
                queryKey: ['annotations', activeProjectUuid, file.id],
              });
            },
          },
        ]}
      >
        <div
          className="org-inspector__msg"
          data-kind="annotation"
          data-mine={mine ? 'true' : undefined}
          data-selected={selected ? 'true' : undefined}
          data-ann-id={ann.id}
          role="button"
          tabIndex={0}
          aria-pressed={selected}
          aria-label={`Annotation ${n} by ${authorLabel}`}
          onClick={() => {
            setSelectedAnnotationId(selected ? null : ann.id);
            if (!selected && canJump) jump();
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setSelectedAnnotationId(selected ? null : ann.id);
              if (!selected && canJump) jump();
            }
          }}
        >
          <Avatar username={ann.author_username ?? '?'} fullName={authorLabel} size="sm" />
          <div className="org-inspector__bubble">
            <div className="org-inspector__msg-head">
              <span className="org-inspector__msg-num">#{n}</span>
              <span className="org-inspector__msg-author">{authorLabel}</span>
              <time className="org-inspector__msg-time" dateTime={ann.created_at}>
                {formatAnnotationDate(ann.created_at)}
              </time>
            </div>
            <div className="org-inspector__msg-body">
              {ann.note_text || <span className="org-inspector__msg-empty">Drawing without note</span>}
            </div>
            <div className="org-inspector__msg-foot">
              {strokes > 0 && (
                <span className="org-inspector__msg-chip">
                  <Icon name="pencil" size="sm" /> {strokes}
                </span>
              )}
              {hasFrame && (
                <span className="org-inspector__msg-chip">
                  <Icon name="film" size="sm" /> f{ann.frame_in}
                  {ann.frame_out !== null && ann.frame_out !== ann.frame_in ? `–${ann.frame_out}` : ''}
                </span>
              )}
              {camPose && (
                <span className="org-inspector__msg-chip">
                  <Icon name="box3d" size="sm" /> camera
                </span>
              )}
              {ann.visibility === 'client' && <Badge tone="accent">client</Badge>}
            </div>
          </div>
        </div>
      </ContextMenu>
    );
  };

  const renderCommentMsg = (c: TaskCommentOut | ClientTaskCommentOut) => {
    const authorLabel = c.author_full_name || ('author_username' in c ? c.author_username : null) || 'Unknown user';
    const mine = Boolean(auth && 'author_id' in c && c.author_id === auth.user.id);
    const linkedId = 'annotation_id' in c ? c.annotation_id : null;
    const linkedN = linkedId ? annNumbers.get(linkedId) : undefined;
    return (
      <div
        key={`c-${c.id}`}
        className="org-inspector__msg"
        data-kind="comment"
        data-mine={mine ? 'true' : undefined}
      >
        <Avatar
          username={('author_username' in c ? c.author_username : null) ?? '?'}
          fullName={authorLabel}
          size="sm"
        />
        <div className="org-inspector__bubble">
          <div className="org-inspector__msg-head">
            <Icon name="comment" size="sm" />
            <span className="org-inspector__msg-author">{authorLabel}</span>
            <time className="org-inspector__msg-time" dateTime={c.created_at}>
              {formatAnnotationDate(c.created_at)}
            </time>
          </div>
          {linkedN !== undefined && linkedId && (
            <button
              type="button"
              className="org-inspector__msg-reply"
              onClick={() => setSelectedAnnotationId(linkedId)}
            >
              ↳ #{linkedN}
            </button>
          )}
          <div className="org-inspector__msg-body">{c.body}</div>
          {c.frame !== null && c.frame !== undefined && (
            <div className="org-inspector__msg-foot">
              <span className="org-inspector__msg-chip">
                <Icon name="film" size="sm" /> f{c.frame}
              </span>
            </div>
          )}
        </div>
      </div>
    );
  };

  const annotationsView = (
    <div className="org-inspector__chat">
      <div className="org-inspector__feed" ref={feedRef} aria-label="Annotations and comments">
        {feed.length === 0 ? (
          <div className="org-inspector__feed-empty">
            <Icon name="message" size="lg" />
            <Text size="sm" variant="muted">
              No annotations on this file yet. Draw on it or type a note below.
            </Text>
          </div>
        ) : (
          feed.map((it) => {
            switch (it.kind) {
              case 'ann':
                return renderAnnotationMsg(it.ann);
              case 'comment':
                return renderCommentMsg(it.c);
              case 'guest':
                return <GuestMessage key={it.g.id} comment={it.g} />;
              case 'doc':
                return (
                  <DocNoteMessage
                    key={it.note.id}
                    note={it.note}
                    replies={doc.notes.filter((r) => r.parent_id === it.note.id)}
                    fileId={file.id}
                    project={doc.project}
                    selected={docSelected === it.note.id}
                    where={
                      it.note.kind === 'cell'
                        ? `${columnName(it.note.data.col ?? 0)}${(it.note.data.row ?? 0) + 1}`
                        : `page ${it.note.page}`
                    }
                    run={doc.run}
                    onSelect={() => showNote(it.note)}
                  />
                );
            }
          })
        )}
      </div>
      <div className="org-inspector__composer">
        {canComment && (
          <SegmentedControl<'annotation' | 'comment'>
            size="sm"
            ariaLabel="Send as"
            value={sendMode}
            onChange={setComposeMode}
            options={[
              { value: 'annotation', label: 'Annotation', title: 'Save as a numbered annotation on this file' },
              { value: 'comment', label: 'Task comment', title: 'Post to the selected task thread' },
            ]}
          />
        )}
        <div className="org-inspector__composer-row">
          <TextArea
            value={noteDraft}
            rows={2}
            placeholder={
              sendMode === 'comment'
                ? selectedAnnotationId
                  ? `Reply to #${annNumbers.get(selectedAnnotationId) ?? '?'}…`
                  : 'Write a task comment…'
                : 'Write a note…  Enter to send, Shift+Enter for a new line'
            }
            aria-label="Review annotation note"
            onChange={(e) => onNoteDraftChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
          />
          <Button
            variant="send"
            size="sm"
            aria-label={sendMode === 'comment' ? 'Post comment' : 'Submit annotation'}
            title={sendMode === 'comment' ? 'Post comment' : 'Submit annotation'}
            onClick={send}
          >
            <Icon name="send" size="sm" />
          </Button>
        </div>
      </div>
    </div>
  );

  return (
    <Panel className="org-inspector-panel">
      <div className="org-inspector__shell">
        <div className="org-inspector__switch">
          <SegmentedControl<InspectorView>
            size="sm"
            ariaLabel="Inspector view"
            value={view}
            onChange={setView}
            options={[
              {
                value: 'annotations',
                label: (
                  <span className="org-inspector__switch-label">
                    Annotations <span className="org-inspector__count">{annotations.length + docRoots.length}</span>
                  </span>
                ),
                title: 'Annotations and comments',
              },
              { value: 'structure', label: 'Structure & Info', title: 'Structure and file info' },
            ]}
          />
        </div>
        {view === 'annotations' ? (
          annotationsView
        ) : (
      <ScrollArea>
        <div className="org-inspector__stack">
          {/* ---------------- Structure & Info (bottom) ---------------- */}
          <section className="org-inspector__section" aria-label="Structure and info">
            <div className="org-inspector__section-title">Structure &amp; Info</div>
            <Stack gap="3">
              {inspection.kind === 'unsupported' && (
                <Banner severity="warning" title="Unsupported format">
                  Basic file identity only — preview is not available for this format.
                </Banner>
              )}

              {inspection.kind === 'scene3d' && (
                <>
                  {sceneNodes.length > 0 && (
                    <Stack gap="1">
                      <Text size="sm" variant="muted">
                        Scene / Prim Graph
                      </Text>
                      <Tree
                        key={file.id}
                        nodes={sceneNodes}
                        selectedId={viewerState.selectedPrimPath}
                        defaultExpandedIds={expandedSceneIds}
                        ariaLabel="Scene hierarchy"
                        className="org-inspector__scene-tree"
                        onSelect={(node) => onUpdateState({ selectedPrimPath: node.id })}
                      />
                    </Stack>
                  )}

                  {variants.length > 0 && (
                    <Stack gap="1">
                      <Text size="sm" variant="muted">
                        USD Variant Sets
                      </Text>
                      {variants.map((v) => (
                        <div key={`${v.prim}:${v.set}`} className="org-inspector__aov-row">
                          <span>
                            {v.prim} [{v.set}]
                          </span>
                          <Badge tone="accent">{v.selected}</Badge>
                        </div>
                      ))}
                    </Stack>
                  )}

                  {layerStack.length > 0 && (
                    <Stack gap="1">
                      <Text size="sm" variant="muted">
                        USD Layer Stack
                      </Text>
                      {layerStack.map((l) => (
                        <Text key={l} size="sm" variant="mono" truncate>
                          {l}
                        </Text>
                      ))}
                    </Stack>
                  )}

                  {materials.length > 0 && (
                    <Stack gap="1">
                      <Text size="sm" variant="muted">
                        Materials ({materials.length})
                      </Text>
                      <div className="org-inspector__aovs">
                        {materials.map((m, idx) => (
                          <div key={idx} className="org-inspector__aov-row">
                            <span>{m.name}</span>
                            <Badge tone="neutral">PBR</Badge>
                          </div>
                        ))}
                      </div>
                    </Stack>
                  )}

                  {textures.length > 0 && (
                    <Stack gap="1">
                      <Text size="sm" variant="muted">
                        Textures (click to inspect in 2D)
                      </Text>
                      <div className="org-inspector__aovs">
                        {textures.map((t) => (
                          <button
                            key={t.index}
                            type="button"
                            data-selected={
                              viewerState.activeTextureIndex === t.index ? 'true' : undefined
                            }
                            className="org-inspector__aov-row"
                            onClick={() =>
                              onUpdateState({ activeTextureIndex: t.index, frozen: false })
                            }
                          >
                            <span>{t.name}</span>
                            <Badge tone="accent">2D View</Badge>
                          </button>
                        ))}
                      </div>
                    </Stack>
                  )}
                </>
              )}

              {streamRows.length > 0 && (
                <Stack gap="1">
                  <Text size="sm" variant="muted">
                    Media Streams ({streamRows.length})
                  </Text>
                  <Table columns={STREAM_COLS} rows={streamRows} />
                </Stack>
              )}

              {timelineClips.length > 0 && (
                <Stack gap="1">
                  <Text size="sm" variant="muted">
                    Timeline Clips ({timelineClips.length})
                  </Text>
                  <div className="org-inspector__aovs">
                    {timelineClips.map((c, idx) => (
                      <button
                        key={`${c.name}-${idx}`}
                        type="button"
                        className="org-inspector__aov-row"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent('organum:seek-frame', {
                              detail: c.start_frame ?? 0,
                            }),
                          )
                        }
                      >
                        <span>{c.name}</span>
                        <Badge tone="neutral">
                          F{c.start_frame ?? 0} ({c.duration_frames ?? 0}f)
                        </Badge>
                      </button>
                    ))}
                  </div>
                </Stack>
              )}

              {showLayerStripLink && (
                <Stack gap="1">
                  <button
                    type="button"
                    className="org-inspector__aov-row"
                    onClick={() =>
                      window.dispatchEvent(new CustomEvent('organum:focus-layer-strip'))
                    }
                  >
                    <span>
                      {inspection.capabilities?.udim
                        ? `UDIM Tiles (${String(inspection.summary?.udim_tile_count ?? 0)})`
                        : aovs.length > 0
                          ? `EXR AOVs (${aovs.length})`
                          : `Layers / Pages (${layers.length})`}
                    </span>
                    <Badge tone="accent">See layer strip</Badge>
                  </button>
                </Stack>
              )}

              {!hasStructureContent && inspection.kind !== 'unsupported' && (
                <Text size="sm" variant="muted">
                  Single-layer flat media.
                </Text>
              )}

              {txMips.length > 1 && (
                <Stack gap="1">
                  <Text size="sm" variant="muted">
                    TX Mipmap Levels ({txMips.length})
                  </Text>
                  <div className="org-inspector__aovs">
                    {txMips.map((m) => (
                      <button
                        key={m.level}
                        type="button"
                        data-selected={viewerState.activePage === m.level ? 'true' : undefined}
                        className="org-inspector__aov-row"
                        onClick={() => onUpdateState({ activePage: m.level })}
                      >
                        <span>Mip {m.level}</span>
                        <Badge tone={viewerState.activePage === m.level ? 'accent' : 'neutral'}>
                          {m.width}×{m.height}
                        </Badge>
                      </button>
                    ))}
                  </div>
                </Stack>
              )}

              {inspection.kind === 'image2d' && animFrames > 1 && (
                <Stack gap="1">
                  <Text size="sm" variant="muted">
                    Animated Image Frames ({animFrames})
                  </Text>
                  <div className="org-inspector__aovs">
                    {Array.from({ length: Math.min(24, animFrames) }, (_, idx) => (
                      <button
                        key={idx}
                        type="button"
                        data-selected={viewerState.activePage === idx ? 'true' : undefined}
                        className="org-inspector__aov-row"
                        onClick={() => onUpdateState({ activePage: idx })}
                      >
                        <span>Frame {idx + 1}</span>
                        <Badge tone={viewerState.activePage === idx ? 'accent' : 'neutral'}>
                          {idx === 0 ? 'Initial' : `#${idx}`}
                        </Badge>
                      </button>
                    ))}
                  </div>
                </Stack>
              )}

              {inspection.kind === 'document' && docPages.length > 0 && (
                <Stack gap="1">
                  <Text size="sm" variant="muted">
                    PDF Pages ({docPages.length})
                  </Text>
                  <div className="org-inspector__aovs">
                    {docPages.map((p) => (
                      <button
                        key={p.index}
                        type="button"
                        className="org-inspector__aov-row"
                        onClick={() =>
                          window.dispatchEvent(
                            new CustomEvent('organum:pdf-page', { detail: { page: p.index } }),
                          )
                        }
                      >
                        <span>{p.label}</span>
                        <Badge tone="neutral">
                          {Math.round(p.width)}×{Math.round(p.height)}pt
                        </Badge>
                      </button>
                    ))}
                  </div>
                </Stack>
              )}

              {inspection.kind === 'data' && dataCols.length > 0 && (
                <Stack gap="1">
                  <Text size="sm" variant="muted">
                    CSV Columns ({dataCols.length})
                  </Text>
                  <Table
                    columns={[
                      { key: 'name', header: 'Column', mono: true },
                      { key: 'type', header: 'Type', mono: true },
                    ]}
                    rows={dataCols}
                  />
                </Stack>
              )}

              {inspection.kind === 'data' && sceneNodes.length > 0 && (
                <Stack gap="1">
                  <Text size="sm" variant="muted">
                    Data Structure
                  </Text>
                  <Tree
                    key={file.id}
                    nodes={sceneNodes}
                    defaultExpandedIds={expandedSceneIds}
                    ariaLabel="Data structure tree"
                    className="org-inspector__scene-tree"
                  />
                </Stack>
              )}

              {imageHistogram && (
                <Stack gap="1">
                  <button
                    type="button"
                    className="org-inspector__aov-row"
                    onClick={() => setScopesOpen((o) => !o)}
                    aria-expanded={scopesOpen}
                  >
                    <span>Scopes (RGB / Luma Histogram)</span>
                    <Badge tone="neutral">{scopesOpen ? 'Hide' : 'Show'}</Badge>
                  </button>
                  {scopesOpen && (
                    <Histogram
                      compact
                      channels={[
                        { id: 'r', label: 'R', bins: imageHistogram.r, color: 'var(--axis-x)' },
                        { id: 'g', label: 'G', bins: imageHistogram.g, color: 'var(--axis-y)' },
                        { id: 'b', label: 'B', bins: imageHistogram.b, color: 'var(--axis-z)' },
                        {
                          id: 'y',
                          label: 'Y',
                          bins: imageHistogram.luma,
                          color: 'var(--series-8)',
                        },
                      ]}
                    />
                  )}
                </Stack>
              )}

              <Stack gap="1">
                <SearchField
                  value={metaQuery}
                  onChange={setMetaQuery}
                  placeholder="Search file info & metadata..."
                  ariaLabel="Search file info and metadata"
                />
                {fileFacts.length > 0 ? (
                  <Table columns={INFO_COLS} rows={fileFacts} />
                ) : (
                  <Text size="sm" variant="muted">
                    No matching properties.
                  </Text>
                )}
              </Stack>
            </Stack>
          </section>
        </div>
      </ScrollArea>
        )}
      </div>
    </Panel>
  );
}
