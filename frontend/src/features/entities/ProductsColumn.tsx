import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState, type DragEvent } from 'react';
import {
  Badge,
  ContextMenu,
  Icon,
  Text,
  useToast,
  type IconName,
} from '../../components/ui';
import {
  apiClient,
  type EntityOut,
  type FileSummaryOut,
  type LauncherOut,
  type ProductVersionOut,
  type TaskOut,
  type TransitionOptionOut,
} from '../../lib/api/client';
import { useAuthStore } from '../auth/authStore';
import { useProjectStore } from '../project/projectStore';
import { ShareDialog } from '../share/ShareDialog';
import { ConfirmTrashDialog, OpenWithDialog, PublishDialog } from './EntityDialogs';
import { downloadUrl } from '../../lib/download';
import { TaskTransitionDialog } from '../tasks/TaskTransitionDialog';
import './ProductsColumn.css';

function iconForMedia(kind: string): IconName {
  switch (kind) {
    case 'image2d':
      return 'image';
    case 'video':
      return 'video';
    case 'scene3d':
      return 'box3d';
    case 'audio':
      return 'audio';
    case 'document':
      return 'doc';
    case 'data':
      return 'table';
    default:
      return 'file';
  }
}

export interface PendingPublish {
  source: 'scenefiles' | 'upload';
  scenefileRelPaths?: string[];
  uploadFiles?: File[];
  labels: string[];
}

const EMPTY_LAUNCHERS: LauncherOut[] = [];

export function ProductsColumn({
  entity,
  task,
  selectedFileId,
  onSelectFile,
  pendingExternalPublish,
  onClearExternalPublish,
}: {
  entity: EntityOut | null;
  task: TaskOut | null;
  selectedFileId: string | null;
  onSelectFile: (file: FileSummaryOut) => void;
  pendingExternalPublish: PendingPublish | null;
  onClearExternalPublish: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const activeProjectUuid = useProjectStore((s) => s.activeProjectUuid);

  const [expandedVersions, setExpandedVersions] = useState<Record<string, boolean>>({});
  const [dropActive, setDropActive] = useState(false);
  const [localPublish, setLocalPublish] = useState<PendingPublish | null>(null);
  const [deletingVersion, setDeletingVersion] = useState<ProductVersionOut | null>(null);
  const [sharing, setSharing] = useState<ProductVersionOut | null>(null);
  const canShare = useAuthStore((s) => s.auth?.capabilities?.includes('share.create') ?? false);
  const [openWithFile, setOpenWithFile] = useState<FileSummaryOut | null>(null);

  const { data: launchersData } = useQuery({
    queryKey: ['launchers'],
    queryFn: () => apiClient.listLaunchers(),
    enabled: Boolean(openWithFile),
  });
  const launchers = launchersData ?? EMPTY_LAUNCHERS;

  const product = task?.product ?? null;
  const versionsAsc = useMemo(
    () => [...(product?.versions ?? [])].sort((a, b) => a.version_number - b.version_number),
    [product?.versions],
  );
  // Newest first in the "All versions" list.
  const versionsDesc = useMemo(() => [...versionsAsc].reverse(), [versionsAsc]);
  const masterVersion = useMemo(
    () => versionsAsc.find((v) => v.id === product?.master_version_id) ?? null,
    [versionsAsc, product?.master_version_id],
  );

  const refreshTree = async () => {
    await queryClient.invalidateQueries({ queryKey: ['entities', activeProjectUuid] });
  };

  const handleSetMaster = async (versionId: string) => {
    if (!product) return;
    await apiClient.setProductMaster(product.id, versionId, activeProjectUuid);
    await refreshTree();
    toast.push('success', 'Updated MASTER version and master.json');
  };

  const [submitting, setSubmitting] = useState<{
    option: TransitionOptionOut;
    versionId: string;
    versions: ProductVersionOut[];
  } | null>(null);
  const submitTransition = async (option: TransitionOptionOut, versionId: string, comment?: string | null) => {
    if (!task) return;
    await apiClient.transitionTask(
      task.id,
      { to: option.to, version_id: versionId, comment: comment ?? null },
      activeProjectUuid,
    );
    await Promise.all([
      refreshTree(),
      queryClient.invalidateQueries({ queryKey: ['task', activeProjectUuid, task.id] }),
      queryClient.invalidateQueries({ queryKey: ['review-queue', activeProjectUuid] }),
    ]);
    toast.push('success', `${task.name}: sent to review (${option.to})`);
  };
  /** Submits the task for review with this version, when its workflow allows it now. */
  const submitForReview = async (versionId: string) => {
    if (!task) return;
    try {
      const det = await apiClient.getTask(task.id, activeProjectUuid);
      const option = (det.allowed_transitions ?? []).find((o) => o.to.startsWith('P_'));
      if (!option) {
        toast.push('warning', `${task.name} cannot be sent to review now (status ${det.status}).`);
        return;
      }
      if (option.requires_comment) {
        setSubmitting({ option, versionId, versions: (det.product?.versions ?? []) as ProductVersionOut[] });
        return;
      }
      await submitTransition(option, versionId);
    } catch (err) {
      toast.push('danger', err instanceof Error ? err.message : 'Submit failed');
    }
  };
  const submitItem = (versionId: string) => ({
    id: 'submit',
    label: 'Submit for review',
    disabled: !task,
    onSelect: () => void submitForReview(versionId),
  });

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDropActive(false);
    if (!task) return;

    const rawScene = e.dataTransfer.getData('application/x-organum-scenefiles');
    if (rawScene) {
      try {
        const parsed = JSON.parse(rawScene) as { taskId: string; relPaths: string[] };
        if (parsed.taskId === task.id && parsed.relPaths.length > 0) {
          setLocalPublish({
            source: 'scenefiles',
            scenefileRelPaths: parsed.relPaths,
            labels: parsed.relPaths,
          });
          return;
        }
      } catch {
        // ignore invalid payload
      }
    }

    const osFiles = Array.from(e.dataTransfer.files ?? []);
    if (osFiles.length > 0) {
      setLocalPublish({
        source: 'upload',
        uploadFiles: osFiles,
        labels: osFiles.map((f) => f.name),
      });
    }
  };

  const activePublish = localPublish ?? pendingExternalPublish;

  const renderFileRow = (f: FileSummaryOut, keyPrefix: string, versionId: string) => {
    const selected = f.id === selectedFileId;
    const canThumb = f.media_kind === 'image2d' || f.media_kind === 'video';
    return (
      <ContextMenu
        key={`${keyPrefix}:${f.id}`}
        items={[
          { id: 'open', label: 'Open in Viewer', onSelect: () => onSelectFile(f) },
          submitItem(versionId),
          f.is_sequence && task
            ? {
                id: 'download',
                label: 'Download sequence (version .zip)',
                onSelect: () =>
                  downloadUrl(apiClient.productVersionDownloadUrl(task.id, versionId, activeProjectUuid)),
              }
            : {
                id: 'download',
                label: 'Download file',
                onSelect: () =>
                  downloadUrl(apiClient.fileDownloadUrl(f.id, activeProjectUuid), f.filename),
              },
          ...(canThumb && entity
            ? [
                {
                  id: 'set-thumb',
                  label: 'Set as Entity Thumbnail',
                  onSelect: async () => {
                    await apiClient.putEntityThumbnail(
                      entity.id,
                      { source: 'manual', file_id: f.id },
                      activeProjectUuid,
                    );
                    await refreshTree();
                    toast.push('success', `Set '${f.filename}' as entity thumbnail`);
                  },
                },
              ]
            : []),
          ...(f.is_sequence
            ? [
                {
                  id: 'seq-udim',
                  label: 'Treat Sequence as UDIM Tiles',
                  onSelect: async () => {
                    await apiClient.patchFile(
                      f.id,
                      { sequence_kind: 'udim', sequence_kind_user_override: true },
                      activeProjectUuid,
                    );
                    await refreshTree();
                    toast.push('info', `${f.filename}: UDIM override saved`);
                  },
                },
                {
                  id: 'seq-frames',
                  label: 'Treat Sequence as Frames',
                  onSelect: async () => {
                    await apiClient.patchFile(
                      f.id,
                      { sequence_kind: 'frames', sequence_kind_user_override: true },
                      activeProjectUuid,
                    );
                    await refreshTree();
                    toast.push('info', `${f.filename}: Frame sequence override saved`);
                  },
                },
              ]
            : []),
          {
            id: 'open-with',
            label: 'Open With...',
            onSelect: () => setOpenWithFile(f),
          },
          {
            id: 'reveal',
            label: 'Reveal in File Manager',
            onSelect: async () => {
              await apiClient.revealPath(f.relative_path, activeProjectUuid);
            },
          },
        ]}
      >
        <button
          type="button"
          role="treeitem"
          aria-selected={selected}
          data-file-id={f.id}
          data-selected={selected ? 'true' : undefined}
          className="org-prodcol__filerow"
          title={f.relative_path}
          onClick={() => onSelectFile(f)}
        >
          <Icon name={iconForMedia(f.media_kind)} size="sm" />
          <span className="org-prodcol__filename">{f.filename}</span>
          {f.sequence_kind_user_override && (
            <Badge tone="accent">{f.sequence_kind.toUpperCase()}</Badge>
          )}
          <Badge tone={f.media_kind === 'unsupported' ? 'neutral' : 'accent'}>
            {f.detected_format}
          </Badge>
        </button>
      </ContextMenu>
    );
  };

  const renderVersion = (ver: ProductVersionOut, isMasterSlot: boolean) => {
    const isMaster = ver.id === product?.master_version_id;
    const expanded = expandedVersions[isMasterSlot ? `m:${ver.id}` : ver.id] ?? isMasterSlot;
    const toggleKey = isMasterSlot ? `m:${ver.id}` : ver.id;
    const dateStr = ver.created_at ? ver.created_at.slice(0, 10) : '';

    return (
      <div
        key={toggleKey}
        className="org-prodcol__verblock"
        data-master={isMasterSlot ? 'true' : undefined}
      >
        <ContextMenu
          items={[
            submitItem(ver.id),
            ...(!isMaster
              ? [
                  {
                    id: 'master',
                    label: 'Set as MASTER',
                    onSelect: () => void handleSetMaster(ver.id),
                  },
                ]
              : []),
            {
              id: 'download',
              label: `Download ${ver.label} (.zip)`,
              disabled: !task,
              onSelect: () =>
                task && downloadUrl(apiClient.productVersionDownloadUrl(task.id, ver.id, activeProjectUuid)),
            },
            {
              id: 'reveal',
              label: 'Reveal in File Manager',
              onSelect: async () => {
                await apiClient.revealPath(ver.rel_path, activeProjectUuid);
              },
            },
            { id: 'sep', label: '', separator: true },
            {
              id: 'del',
              label: 'Delete Version...',
              onSelect: () => setDeletingVersion(ver),
            },
          ]}
        >
          <div
            className="org-prodcol__verrow"
            onClick={() => setExpandedVersions((prev) => ({ ...prev, [toggleKey]: !expanded }))}
          >
            <Icon name={expanded ? 'chevron-down' : 'chevron-right'} size="sm" />
            <button
              type="button"
              className="org-prodcol__star"
              data-master={isMaster ? 'true' : undefined}
              aria-label={isMaster ? `${ver.label} is MASTER` : `Star ${ver.label} as MASTER`}
              aria-pressed={isMaster}
              title={isMaster ? 'Current MASTER version' : 'Star as MASTER version'}
              onClick={(e) => {
                e.stopPropagation();
                void handleSetMaster(ver.id);
              }}
            >
              <Icon name={isMaster ? 'star-filled' : 'star'} size="sm" />
            </button>
            {isMasterSlot && (
              <span className="org-prodcol__master-tag">
                <Badge tone="accent">MASTER</Badge>
              </span>
            )}
            <span className="org-prodcol__verlabel">{ver.label}</span>
            <button
              type="button"
              className="org-prodcol__dl"
              aria-label={`Download ${ver.label} as .zip`}
              title={`Download ${ver.label} (.zip)`}
              onClick={(e) => {
                e.stopPropagation();
                if (task) downloadUrl(apiClient.productVersionDownloadUrl(task.id, ver.id, activeProjectUuid));
              }}
            >
              <Icon name="download" size="sm" />
            </button>
            {canShare && (
              <button
                type="button"
                className="org-prodcol__dl"
                aria-label={`Share ${ver.label}`}
                title={`Share ${ver.label} as a playlist`}
                onClick={(e) => {
                  e.stopPropagation();
                  setSharing(ver);
                }}
              >
                <Icon name="send" size="sm" />
              </button>
            )}
            <span className="org-prodcol__comment" title={ver.comment}>
              {ver.comment || 'No comment'}
            </span>
            <span
              className="org-prodcol__meta"
              title={`${ver.author_name ?? 'artist'} · ${dateStr} · ${ver.files?.length ?? 0} files`}
            >
              {ver.author_name ?? 'artist'} · {dateStr} · {ver.files?.length ?? 0}f
            </span>
          </div>
        </ContextMenu>
        {expanded && (
          <div className="org-prodcol__files">
            {(ver.files ?? []).map((f) => renderFileRow(f, toggleKey, ver.id))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div
      className="org-prodcol"
      data-drop-active={dropActive ? 'true' : undefined}
      onDragOver={(e) => {
        if (task) {
          e.preventDefault();
          setDropActive(true);
        }
      }}
      onDragLeave={() => setDropActive(false)}
      onDrop={handleDrop}
    >
      <div className="org-prodcol__header">
        <Text size="sm" variant="muted">
          Products
        </Text>
        {task && (
          <span className="org-prodcol__task-name" title={task.name}>
            {task.name}
          </span>
        )}
      </div>

      <div className="org-prodcol__list" role="tree" aria-label="Task product versions">
        {!task ? (
          <div className="org-prodcol__empty">
            <Text size="sm" variant="muted">
              Select a task in Column 2.
            </Text>
          </div>
        ) : versionsAsc.length === 0 ? (
          <div className="org-prodcol__empty">
            <Text size="sm" variant="muted">
              No published versions yet.
            </Text>
          </div>
        ) : (
          <>
            {masterVersion && renderVersion(masterVersion, true)}
            <div className="org-prodcol__group-label">
              <Text size="sm" variant="muted">
                All versions ({versionsAsc.length})
              </Text>
            </div>
            {versionsDesc.map((v) => renderVersion(v, false))}
          </>
        )}
      </div>

      {sharing && (
        <ShareDialog
          product={{
            title: [entity?.name, task?.name, sharing.label].filter(Boolean).join(' '),
            files: (sharing.files ?? []).map((f) => ({
              id: f.id,
              label: `${entity?.name ?? ''} / ${sharing.label} / ${f.filename}`,
            })),
          }}
          onClose={() => setSharing(null)}
        />
      )}

      <PublishDialog
        open={Boolean(activePublish)}
        onOpenChange={(open) => {
          if (!open) {
            setLocalPublish(null);
            onClearExternalPublish();
          }
        }}
        fileLabels={activePublish?.labels ?? []}
        isFirstVersion={versionsAsc.length === 0}
        onPublish={async (comment, setMaster) => {
          if (!task || !activePublish) return;
          if (activePublish.source === 'scenefiles' && activePublish.scenefileRelPaths) {
            const ver = await apiClient.publishScenefiles(
              task.id,
              {
                scenefile_rel_paths: activePublish.scenefileRelPaths,
                comment,
                set_master: setMaster,
              },
              activeProjectUuid,
            );
            toast.push('success', `Published ${ver.label}`);
          } else if (activePublish.source === 'upload' && activePublish.uploadFiles) {
            const ver = await apiClient.publishUploads(
              task.id,
              activePublish.uploadFiles,
              comment,
              setMaster,
              activeProjectUuid,
            );
            toast.push('success', `Published ${ver.label}`);
          }
          await refreshTree();
        }}
      />

      <ConfirmTrashDialog
        open={Boolean(deletingVersion)}
        onOpenChange={(open) => {
          if (!open) setDeletingVersion(null);
        }}
        title="Delete Product Version"
        message={deletingVersion ? `Move ${deletingVersion.label} to 00_Pipeline/trash/?` : ''}
        onConfirm={async () => {
          if (!deletingVersion) return;
          await apiClient.deleteVersion(deletingVersion.id, activeProjectUuid);
          await refreshTree();
          toast.push('info', `Moved ${deletingVersion.label} to trash`);
        }}
      />

      <OpenWithDialog
        open={Boolean(openWithFile)}
        onOpenChange={(open) => {
          if (!open) setOpenWithFile(null);
        }}
        targetLabel={openWithFile?.filename ?? ''}
        launchers={launchers}
        onLaunch={async (launcherId) => {
          if (!openWithFile) return;
          const res = await apiClient.launchFile(
            openWithFile.relative_path,
            launcherId,
            activeProjectUuid,
          );
          toast.push('success', `Launched via ${res.method}`);
        }}
      />
      <TaskTransitionDialog
        open={submitting !== null}
        onOpenChange={(o) => !o && setSubmitting(null)}
        taskCode={task?.name ?? ''}
        taskName={entity?.name ?? ''}
        targetStatus={submitting?.option.to ?? ''}
        actionLabel="Submit for review"
        actedAsLabel=""
        requiresComment
        requiresVersion={false}
        versions={submitting?.versions ?? []}
        onSubmit={async ({ comment }) => {
          if (submitting) await submitTransition(submitting.option, submitting.versionId, comment);
        }}
      />
    </div>
  );
}
