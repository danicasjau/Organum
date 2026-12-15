import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Avatar,
  Badge,
  Button,
  ContextMenu,
  Icon,
  SegmentedControl,
  Spinner,
  Text,
  useToast,
  type ButtonVariant,
  type IconName,
} from '../../components/ui';
import {
  apiClient,
  type ClientProductOut,
  type ClientReviewQueueItemOut,
  type ProductVersionOut,
  type ReviewQueueItemOut,
  type TransitionOptionOut,
} from '../../lib/api/client';
import { useProjectStore } from '../project/projectStore';
import { hideMenu, useHidden } from './hiddenItemsStore';
import { formatActedAsLabel, formatWaitHours } from './taskHelpers';
import { TaskTransitionDialog } from './TaskTransitionDialog';
import './ReviewQueueView.css';
import { DepartmentTag } from '../departments/DepartmentTag';
import { TaskUnreadDot } from '../reviews/TaskUnreadDot';
import { StatusMenu } from './statusChange';

type QueueEntry = ReviewQueueItemOut | ClientReviewQueueItemOut;
type AnyVersion = ProductVersionOut | NonNullable<ClientProductOut['versions']>[number];
type Transition = Pick<TransitionOptionOut, 'to' | 'action' | 'requires_comment'>;

function isFullQueueItem(item: QueueEntry): item is ReviewQueueItemOut {
  return 'submitter_name' in item || 'on_behalf' in item;
}

const DAY = 24;

/** Look of each review decision, the same keys as the review panel. */
function keyOf(t: Transition): { label: string; variant: ButtonVariant; icon: IconName } | null {
  if (t.action === 'approve') return { label: 'Approve', variant: 'approve', icon: 'check-circle' };
  if (t.to === 'RTK') return { label: 'Request changes', variant: 'changes', icon: 'redo' };
  if (t.to === 'HLD') return { label: 'Hold', variant: 'hold', icon: 'pause' };
  return null;
}

/** One decision of each kind: several routes can lead to the same one. */
export function reviewDecisions(options: ReadonlyArray<Transition>): Transition[] {
  const out = new Map<string, Transition>();
  for (const label of ['Approve', 'Request changes', 'Hold']) {
    const found = options.find((t) => keyOf(t)?.label === label);
    if (found) out.set(label, found);
  }
  return [...out.values()];
}

function Row({
  item,
  project,
  selected,
  busy,
  onSelect,
  onOpen,
  onDecide,
}: {
  item: QueueEntry;
  project: string | null;
  selected: boolean;
  busy: boolean;
  onSelect: () => void;
  onOpen?: () => void;
  onDecide: (t: Transition, versions: AnyVersion[]) => void;
}) {
  const full = isFullQueueItem(item);
  const acted =
    full && item.on_behalf ? 'on behalf of client' : formatActedAsLabel(item.can_act_as);
  // Only the decisions the server allows for this task get a button.
  const { data: detail } = useQuery({
    queryKey: ['task', project, item.task_id],
    queryFn: () => apiClient.getTask(item.task_id, project),
  });
  const decisions = reviewDecisions(detail?.allowed_transitions ?? []);
  const late = item.wait_hours >= 3 * DAY ? 'danger' : item.wait_hours >= DAY ? 'warning' : 'neutral';

  return (
    <div
      role="listitem"
      data-selected={selected ? 'true' : undefined}
      data-late={late}
      className="org-rqueue__card"
      onClick={onSelect}
    >
      <button
        type="button"
        className="org-rqueue__thumb"
        aria-label={`Open ${item.task_code} in viewer`}
        disabled={!onOpen}
        onClick={(e) => {
          e.stopPropagation();
          onOpen?.();
        }}
      >
        {item.thumbnail_file_id ? (
          <img
            src={apiClient.fileThumbnailUrl(item.thumbnail_file_id, project)}
            alt=""
            className="org-rqueue__thumb-img"
          />
        ) : (
          <Icon name="image" size="lg" />
        )}
        <span className="org-rqueue__thumb-play" aria-hidden="true">
          <Icon name="play" size="lg" />
        </span>
      </button>
      <div className="org-rqueue__info">
        <div className="org-rqueue__top">
          <span className="org-rqueue__name">{item.entity_name}</span>
          <Text variant="muted">{item.task_name}</Text>
          <TaskUnreadDot taskId={item.task_id} />
        </div>
        <div className="org-rqueue__line">
          <DepartmentTag name={item.department_name} />
          <StatusMenu
            task={{
              id: item.task_id,
              task_code: item.task_code,
              task_name: item.task_name,
              status: item.status,
            }}
          />
          {item.submitted_version_label && (
            <Badge tone="neutral">{item.submitted_version_label}</Badge>
          )}
          <span className="org-rqueue__code">{item.task_code}</span>
        </div>
        <div className="org-rqueue__line">
          {full && item.submitter_name && (
            <>
              <Avatar username={item.submitter_name} fullName={item.submitter_name} size={20} />
              <Text size="sm">{item.submitter_name}</Text>
            </>
          )}
          <Badge tone={late}>
            <Icon name="clock" size="sm" /> {formatWaitHours(item.wait_hours)}
          </Badge>
          {acted && (
            <Text size="sm" variant="muted">
              You review {acted}
            </Text>
          )}
        </div>
      </div>
      <div className="org-rqueue__actions" onClick={(e) => e.stopPropagation()}>
        <Button size="sm" disabled={!onOpen} onClick={onOpen}>
          <Icon name="eye" size="sm" /> View
        </Button>
        {decisions.map((t) => {
          const key = keyOf(t)!;
          return (
            <Button
              key={key.label}
              size="sm"
              variant={key.variant}
              disabled={busy}
              title={acted ? `${key.label} ${acted}` : key.label}
              onClick={() =>
                onDecide(t, (detail?.product?.versions ?? []) as AnyVersion[])
              }
              iconLeft={<Icon name={key.icon} size="sm" />}
            >
              {key.label}
            </Button>
          );
        })}
      </div>
    </div>
  );
}

export function ReviewQueueView({
  searchQuery = '',
  selectedTaskId = null,
  onSelectTask,
  onOpenInViewer,
}: {
  searchQuery?: string;
  selectedTaskId?: string | null;
  onSelectTask?: (taskId: string) => void;
  onOpenInViewer?: (opts: { taskId: string; fileId?: string | null }) => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const activeProjectUuid = useProjectStore((s) => s.activeProjectUuid);
  const [order, setOrder] = useState<'oldest' | 'newest' | 'department'>('oldest');
  const [pending, setPending] = useState<{
    item: QueueEntry;
    option: Transition;
    versions: AnyVersion[];
  } | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const { data: items = [], isLoading } = useQuery({
    queryKey: ['review-queue', activeProjectUuid],
    queryFn: () => apiClient.listReviewQueue(activeProjectUuid),
    enabled: Boolean(activeProjectUuid),
  });

  const q = searchQuery.trim().toLowerCase();
  const filtered = q
    ? items.filter(
        (it) =>
          it.task_code.toLowerCase().includes(q) ||
          it.task_name.toLowerCase().includes(q) ||
          it.entity_name.toLowerCase().includes(q) ||
          it.department_name.toLowerCase().includes(q),
      )
    : items;

  const invalidateAll = async (taskId: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['review-queue', activeProjectUuid] }),
      queryClient.invalidateQueries({ queryKey: ['tasks', activeProjectUuid] }),
      queryClient.invalidateQueries({ queryKey: ['my-tasks', activeProjectUuid] }),
      queryClient.invalidateQueries({ queryKey: ['task', activeProjectUuid, taskId] }),
      queryClient.invalidateQueries({ queryKey: ['entities', activeProjectUuid] }),
    ]);
  };

  const decide = async (item: QueueEntry, option: Transition, versions: AnyVersion[]) => {
    if (option.action !== 'approve' || option.requires_comment) {
      setPending({ item, option, versions });
      return;
    }
    setBusyTaskId(item.task_id);
    try {
      await apiClient.transitionTask(
        item.task_id,
        { to: option.to, version_id: item.submitted_version_id ?? null },
        activeProjectUuid,
      );
      await invalidateAll(item.task_id);
      toast.push('success', `Approved ${item.task_code}`);
    } catch (err) {
      toast.push('danger', err instanceof Error ? err.message : 'Approve failed');
    } finally {
      setBusyTaskId(null);
    }
  };

  const hiddenRq = useHidden('review');
  const shown = filtered
    .filter((it) => !hiddenRq.hiddenRows.has(it.task_id))
    .sort((a, b) =>
      order === 'newest'
        ? a.wait_hours - b.wait_hours
        : (order === 'department' ? a.department_name.localeCompare(b.department_name) : 0) ||
          b.wait_hours - a.wait_hours,
    );

  if (isLoading) {
    return (
      <div className="org-rqueue org-rqueue--empty" data-ui="review-queue">
        <Spinner label="Loading review queue" />
      </div>
    );
  }

  const pendingKey = pending ? keyOf(pending.option) : null;
  return (
    <div className="org-rqueue" data-ui="review-queue">
      <div className="org-rqueue__bar">
        <strong>{shown.length === 1 ? '1 task to review' : `${shown.length} tasks to review`}</strong>
        <span className="org-rqueue__grow" />
        {hiddenRq.count > 0 && (
          <Button size="sm" onClick={hiddenRq.showAll}>
            Show all ({hiddenRq.count})
          </Button>
        )}
        <SegmentedControl
          size="sm"
          ariaLabel="Review queue order"
          value={order}
          onChange={setOrder}
          options={[
            { value: 'oldest', label: 'Oldest' },
            { value: 'newest', label: 'Newest' },
            { value: 'department', label: 'Department' },
          ]}
        />
      </div>
      {shown.length === 0 ? (
        <div className="org-rqueue__empty">
          <Text size="sm" variant="muted">
            No tasks currently awaiting your review.
          </Text>
        </div>
      ) : (
        <div className="org-rqueue__list" role="list" aria-label="Tasks awaiting review">
          {shown.map((item) => (
            <ContextMenu
              key={item.task_id}
              items={hideMenu(
                'row',
                item.task_code,
                () => hiddenRq.hideRow(item.task_id),
                hiddenRq.count,
                hiddenRq.showAll,
              )}
            >
              <div>
                <Row
                  item={item}
                  project={activeProjectUuid}
                  selected={item.task_id === selectedTaskId}
                  busy={busyTaskId === item.task_id}
                  onSelect={() => onSelectTask?.(item.task_id)}
                  onOpen={
                    onOpenInViewer
                      ? () =>
                          onOpenInViewer({
                            taskId: item.task_id,
                            fileId: item.thumbnail_file_id ?? null,
                          })
                      : undefined
                  }
                  onDecide={(option, versions) => void decide(item, option, versions)}
                />
              </div>
            </ContextMenu>
          ))}
        </div>
      )}

      <TaskTransitionDialog
        open={pending !== null}
        onOpenChange={(o) => {
          if (!o) setPending(null);
        }}
        taskCode={pending?.item.task_code ?? ''}
        taskName={pending?.item.task_name ?? ''}
        targetStatus={pending?.option.to ?? 'RTK'}
        actionLabel={pendingKey?.label ?? ''}
        actedAsLabel={formatActedAsLabel(pending?.item.can_act_as)}
        requiresComment={pending?.option.to === 'RTK' || Boolean(pending?.option.requires_comment)}
        requiresVersion={false}
        versions={pending?.versions ?? []}
        onSubmit={async ({ comment }) => {
          if (!pending) return;
          const { item, option } = pending;
          await apiClient.transitionTask(
            item.task_id,
            {
              to: option.to,
              comment: comment ?? null,
              ...(option.action === 'approve' ? { version_id: item.submitted_version_id ?? null } : {}),
            },
            activeProjectUuid,
          );
          await invalidateAll(item.task_id);
          toast.push('info', `${pendingKey?.label ?? 'Updated'}: ${item.task_code}`);
        }}
      />
    </div>
  );
}
