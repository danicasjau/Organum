import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  CapacityBadgeList,
  Checkbox,
  DatePicker,
  formatDisplayDate,
  Icon,
  NumberField,
  PrioritySegmented,
  ScrollArea,
  Select,
  Spinner,
  Stack,
  StatusChip,
  Text,
  TextArea,
  ReviewCard,
  toPriorityLevel,
  UserPicker,
  useToast,
  type UserPickerOption,
} from '../../components/ui';
import {
  apiClient,
  askNotify,
  type ClientTaskDetailOut,
  type LinkedStudioOut,
  type TaskDetailOut,
  type TransitionOptionOut,
  type UserOut,
} from '../../lib/api/client';
import { hasPerm, useAuthStore } from '../auth/authStore';
import { DepartmentTag } from '../departments/DepartmentTag';
import { WatchToggle } from '../notifications/NotifyChoice';
import { DEFAULT_PASTEL, isPastel, type PastelName } from '../../lib/palette';
import { PastelPicker } from './PastelPicker';
import { useProjectStore } from '../project/projectStore';
import { buildReviewFeed } from '../reviews/reviewFeed';
import { useReviewSeenStore } from '../reviews/reviewSeenStore';
import { ShareWithClientDialog } from './ShareWithClientDialog';
import {
  canPerformOnTask,
  formatActedAsLabel,
  isFullTaskDetail,
  isOverdueDate,
  splitMentionSegments,
} from './taskHelpers';
import { downloadUrl } from '../../lib/download';
import { TaskTransitionDialog } from './TaskTransitionDialog';
import './TaskDetail.css';
import { StatusMenu } from './statusChange';

const EMPTY_USERS: UserOut[] = [];

const EMPTY_STUDIOS: LinkedStudioOut[] = [];

type AssignRole = 'artist' | 'lead' | 'supervisor';
interface AssigneeView {
  user_id: string;
  username: string;
  full_name: string;
  avatar_file: string | null;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && [...a].sort().join() === [...b].sort().join();
}

const PEOPLE_ROLES = [
  { role: 'artist', label: 'Artists', placeholder: 'Assign artist...' },
  { role: 'lead', label: 'Leads', placeholder: 'Assign lead...' },
  { role: 'supervisor', label: 'Supervisors', placeholder: 'Assign supervisor...' },
] as const;

/** Fields edited in the panel and saved together with the Save button. */
interface TaskFields {
  priority: string;
  /** Gantt pastel; null follows the project's base colour. */
  color: PastelName | null;
  ideal_start_date: string | null;
  ideal_finish_date: string | null;
  bid_hours: number;
  description: string;
  needs_lead_review: boolean;
  needs_sup_review: boolean;
  needs_client_review: boolean;
}

function savedFields(t: TaskDetailOut): TaskFields {
  return {
    priority: t.priority ?? 'normal',
    color: isPastel(t.color) ? t.color : null,
    ideal_start_date: t.ideal_start_date ?? null,
    ideal_finish_date: t.ideal_finish_date ?? null,
    bid_hours: t.bid_hours ?? 0,
    description: t.description ?? '',
    needs_lead_review: Boolean(t.needs_lead_review),
    needs_sup_review: Boolean(t.needs_sup_review),
    needs_client_review: Boolean(t.needs_client_review),
  };
}

/** Admin overrides for these workflow steps are hidden from the panel (they are artist actions). */
function isHiddenAdminTransition(opt: TransitionOptionOut): boolean {
  if (opt.acted_as !== 'role:admin') return false;
  const action = opt.action.toLowerCase();
  return action.startsWith('start') || action.startsWith('hold');
}

function SectionBlock({
  title,
  badge,
  defaultOpen = true,
  children,
}: {
  title: string;
  badge?: string;
  defaultOpen?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="org-tdet__section">
      <button
        type="button"
        className="org-tdet__sec-hdr"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
      >
        <Icon name={open ? 'chevron-down' : 'chevron-right'} size="sm" />
        <span className="org-tdet__sec-title">{title}</span>
        {badge && <Badge tone="neutral">{badge}</Badge>}
      </button>
      {open && <div className="org-tdet__sec-body">{children}</div>}
    </section>
  );
}

function CommentBody({ body }: { body: string }) {
  const segs = splitMentionSegments(body);
  return (
    <span className="org-tdet__cmt-text">
      {segs.map((s, i) =>
        s.isMention ? (
          <span key={`${i}-${s.text}`} className="org-tdet__mention">
            {s.text}
          </span>
        ) : (
          <span key={`${i}-${s.text}`}>{s.text}</span>
        ),
      )}
    </span>
  );
}

export interface TaskDetailProps {
  taskId: string;
  compact?: boolean;
  /**
   * Shown in a side panel (/tasks, /entities). The panel looks the same everywhere; kept for
   * callers that still pass it.
   */
  dock?: boolean;
  onClose?: () => void;
  onOpenInViewer?: (opts: {
    taskId: string;
    fileId?: string | null;
    frame?: number | null;
  }) => void;
  onSelectTask?: (taskId: string) => void;
}

export function TaskDetail({
  taskId,
  compact = false,
  onClose,
  onOpenInViewer,
  onSelectTask,
}: TaskDetailProps) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const auth = useAuthStore((s) => s.auth);
  const activeProjectUuid = useProjectStore((s) => s.activeProjectUuid);
  const isClientRole = auth?.user.role_name === 'client';

  const {
    data: detail,
    isLoading,
    isError,
    error,
    refetch,
  } = useQuery({
    queryKey: ['task', activeProjectUuid, taskId],
    queryFn: () => apiClient.getTask(taskId, activeProjectUuid),
    enabled: Boolean(activeProjectUuid && taskId),
  });

  const canViewUsers = hasPerm(auth?.permissions, 'user.view') && !isClientRole;
  const { data: usersData } = useQuery({
    queryKey: ['users', activeProjectUuid],
    queryFn: () => apiClient.listUsers(activeProjectUuid),
    enabled: Boolean(activeProjectUuid && canViewUsers),
  });
  const users = usersData ?? EMPTY_USERS;

  const canViewStudios =
    !isClientRole &&
    (hasPerm(auth?.permissions, 'user.view') || hasPerm(auth?.permissions, 'task.share_client'));
  const { data: studiosData } = useQuery({
    queryKey: ['linked-studios', activeProjectUuid],
    queryFn: () => apiClient.listStudios(activeProjectUuid),
    enabled: Boolean(activeProjectUuid && canViewStudios),
  });
  const studios = studiosData ?? EMPTY_STUDIOS;

  // CR04 §6: scheduled outside an assignee's / department's / studio's activation period.
  const { data: scheduleWarnings } = useQuery({
    queryKey: ['schedule-warnings', activeProjectUuid, taskId],
    queryFn: () => apiClient.listScheduleWarnings(taskId, activeProjectUuid),
    enabled: Boolean(activeProjectUuid && taskId && !isClientRole),
    retry: false,
  });

  const [depPicker, setDepPicker] = useState<'in' | 'out' | null>(null);
  const { data: depCandidateResp } = useQuery({
    queryKey: ['tasks-dep-candidates', activeProjectUuid],
    queryFn: () => apiClient.listTasks({ limit: 200, sort: 'code' }, activeProjectUuid),
    enabled: Boolean(activeProjectUuid && depPicker && !isClientRole),
  });

  const [edits, setEdits] = useState<Partial<TaskFields>>({});
  const { data: projectSettings } = useQuery({
    queryKey: ['project-settings', activeProjectUuid],
    queryFn: () => apiClient.getProjectSettings(activeProjectUuid),
    enabled: Boolean(activeProjectUuid && !isClientRole),
  });
  const projectPastel: PastelName = isPastel(projectSettings?.gantt_color)
    ? projectSettings.gantt_color
    : DEFAULT_PASTEL;
  // Assignees picked in the panel, per role; sent with Save like the other fields.
  const [assignEdits, setAssignEdits] = useState<Partial<Record<AssignRole, string[]>>>({});
  const [saving, setSaving] = useState(false);
  const [depTargetId, setDepTargetId] = useState('');
  const [depThreshold, setDepThreshold] = useState<'APP' | 'PUBLISHED' | 'ANY_STATUS'>('APP');
  const [commentDraft, setCommentDraft] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);
  const [conflictMsg, setConflictMsg] = useState<string | null>(null);
  const [pendingTransition, setPendingTransition] = useState<TransitionOptionOut | null>(null);
  const [shareOpen, setShareOpen] = useState(false);
  const markSeen = useReviewSeenStore((st) => st.markSeen);
  const [seenBaseline, setSeenBaseline] = useState<{ taskId: string; at: string } | null>(null);

  // Opening a task marks its latest review as seen (clears the red dot everywhere),
  // while remembering the previous baseline to highlight what is new in this view.
  const detailFeedbackAt =
    detail && 'last_feedback_at' in detail ? (detail.last_feedback_at ?? null) : null;
  useEffect(() => {
    if (!detail) return;
    if (seenBaseline?.taskId !== detail.id) {
      setSeenBaseline({
        taskId: detail.id,
        at: useReviewSeenStore.getState().seen[detail.id] ?? '',
      });
    }
    if (detailFeedbackAt) markSeen(detail.id, detailFeedbackAt);
  }, [detail, detailFeedbackAt, seenBaseline?.taskId, markSeen]);

  // Another task, or the saved values changed: start the draft again.
  const detailId = detail?.id;
  useEffect(() => {
    setEdits({});
    setAssignEdits({});
    setConflictMsg(null);
  }, [detailId]);

  const invalidateTask = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['task', activeProjectUuid, taskId] }),
      queryClient.invalidateQueries({ queryKey: ['tasks', activeProjectUuid] }),
      queryClient.invalidateQueries({ queryKey: ['my-tasks', activeProjectUuid] }),
      queryClient.invalidateQueries({ queryKey: ['review-queue', activeProjectUuid] }),
      queryClient.invalidateQueries({ queryKey: ['entities', activeProjectUuid] }),
    ]);
  };

  const flashSaved = () => {
    setSavedNotice(true);
    window.setTimeout(() => setSavedNotice(false), 1800);
  };

  const handleOpenViewer = (fileId?: string | null, frame?: number | null) => {
    if (onOpenInViewer) {
      onOpenInViewer({ taskId, fileId, frame });
      return;
    }
    const qs = new URLSearchParams();
    qs.set('task', taskId);
    if (fileId) qs.set('file', fileId);
    if (frame !== null && frame !== undefined) qs.set('frame', String(frame));
    navigate(`/viewer?${qs.toString()}`);
  };

  const studioById = useMemo(() => {
    const m = new Map<string, LinkedStudioOut>();
    for (const c of studios) m.set(c.id, c);
    return m;
  }, [studios]);

  const userOptions: UserPickerOption[] = useMemo(
    () =>
      users.map((u) => ({
        id: u.id,
        username: u.username,
        fullName: u.full_name,
        roleLabel: u.role_label,
        studioName: u.studio_id ? (studioById.get(u.studio_id)?.name ?? null) : null,
        departmentIds: u.department_ids ?? [],
        avatarUrl: u.avatar_file ? apiClient.userAvatarUrl(u.id, activeProjectUuid) : null,
        isActive: u.is_active,
      })),
    [users, studioById, activeProjectUuid],
  );

  if (isLoading) {
    return (
      <div className="org-tdet org-tdet--loading" data-ui="task-detail">
        <Spinner label="Loading task" />
      </div>
    );
  }

  if (isError || !detail) {
    return (
      <div className="org-tdet" data-ui="task-detail">
        <Banner severity="danger">
          {error instanceof Error ? error.message : 'Unable to load task details'}
        </Banner>
      </div>
    );
  }

  const executeTransition = async (
    opt: TransitionOptionOut,
    extra: { version_id?: string | null; comment?: string | null } = {},
  ) => {
    try {
      await apiClient.transitionTask(
        taskId,
        {
          to: opt.to,
          version_id: extra.version_id ?? null,
          comment: extra.comment ?? null,
        },
        activeProjectUuid,
      );
      await invalidateTask();
      flashSaved();
      toast.push('success', `${detail.task_code} -> ${opt.to}`);
    } catch (err) {
      toast.push('danger', err instanceof Error ? err.message : 'Transition failed');
    }
  };

  const handleTransitionClick = (opt: TransitionOptionOut) => {
    if (opt.requires_comment || opt.requires_version) {
      setPendingTransition(opt);
    } else {
      void executeTransition(opt);
    }
  };

  const handlePostComment = async (kind: 'note' | 'review' = 'note') => {
    const body = commentDraft.trim();
    if (!body) return;
    try {
      const visibility = isClientRole ? 'client' : 'internal';
      await apiClient.createTaskComment(taskId, { body, kind, visibility }, activeProjectUuid);
      setCommentDraft('');
      await invalidateTask();
      flashSaved();
    } catch (err) {
      toast.push('danger', err instanceof Error ? err.message : 'Failed to post comment');
    }
  };

  // Client reduced allowlist view (§15)
  if (!isFullTaskDetail(detail)) {
    const cDetail: ClientTaskDetailOut = detail;
    const clientVersions = cDetail.product?.versions ?? [];
    const canClientComment = hasPerm(auth?.permissions, 'task.comment');
    const clientFeed = buildReviewFeed({
      reviews: cDetail.reviews ?? [],
      comments: (cDetail.comments ?? []).map((c) => ({ ...c, author_username: null })),
      versionLabels: new Map(clientVersions.map((v) => [v.id, v.label])),
    });

    return (
      <div className="org-tdet" data-ui="task-detail" data-client-mode="true">
        <div className="org-tdet__hdr">
          <div className="org-tdet__hdr-top">
            <span className="org-tdet__code">{cDetail.task_code}</span>
            <StatusMenu task={cDetail} compact={false} />
            {onClose && (
              <Button size="sm" variant="icon" aria-label="Close task detail" onClick={onClose}>
                <Icon name="close" size="sm" />
              </Button>
            )}
          </div>
          <h2 className="org-tdet__title" title={cDetail.task_name}>
            {cDetail.task_name}
          </h2>
          <div className="org-tdet__context">
            <DepartmentTag name={cDetail.department_name} className="org-tdet__dept" />
            <span className="org-tdet__entity">{cDetail.entity_name}</span>
          </div>
          {cDetail.ideal_finish_date && (
            <div className="org-tdet__keyfacts">
              <span className="org-tdet__fact">
                <span className="org-tdet__fact-label">Due</span>
                <span className="org-tdet__fact-value">
                  {formatDisplayDate(cDetail.ideal_finish_date)}
                </span>
              </span>
            </div>
          )}
          {(cDetail.allowed_transitions ?? []).length > 0 && (
            <div className="org-tdet__actions">
              {(cDetail.allowed_transitions ?? []).map((opt) => (
                <Button
                  key={`${opt.to}-${opt.action}`}
                  size="sm"
                  variant={opt.to === 'APP' ? 'success' : opt.to === 'RTK' ? 'danger' : 'primary'}
                  onClick={() => handleTransitionClick(opt)}
                >
                  {opt.action}
                </Button>
              ))}
            </div>
          )}
        </div>

        <ScrollArea className="org-tdet__scroll">
          <SectionBlock title="Summary">
            <Text size="sm">{cDetail.description || 'No description provided.'}</Text>
          </SectionBlock>

          <SectionBlock title="Shared Versions" badge={String(clientVersions.length)}>
            {clientVersions.length === 0 ? (
              <Text size="sm" variant="muted">
                No versions shared yet.
              </Text>
            ) : (
              <Stack gap="1">
                {clientVersions.map((ver) => (
                  <div key={ver.id} className="org-tdet__row-box">
                    <span>
                      <strong>{ver.label}</strong> ({ver.files?.length ?? 0} files)
                    </span>
                    <Button size="sm" onClick={() => handleOpenViewer(ver.files?.[0]?.id ?? null)}>
                      Open in viewer
                    </Button>
                  </div>
                ))}
              </Stack>
            )}
          </SectionBlock>

          <SectionBlock title="Reviews" badge={String(clientFeed.length)}>
            <Stack gap="2">
              {clientFeed.length === 0 && (
                <Text size="sm" variant="muted">
                  No reviews yet.
                </Text>
              )}
              {clientFeed.map((item) => (
                <ReviewCard
                  key={item.key}
                  title={item.title}
                  tone={item.tone}
                  tag={item.tag}
                  author={item.author}
                  authorLabel={item.authorLabel}
                  at={item.at}
                  taskLabel={cDetail.task_code}
                  chips={item.chips}
                  imageUrl={
                    item.fileId ? apiClient.fileThumbnailUrl(item.fileId, activeProjectUuid) : null
                  }
                  onImageClick={
                    item.fileId ? () => handleOpenViewer(item.fileId, item.frame) : undefined
                  }
                  body={item.body ? <CommentBody body={item.body} /> : undefined}
                />
              ))}
              {canClientComment && (
                <Stack gap="1">
                  <TextArea
                    aria-label="Client comment"
                    rows={2}
                    placeholder="Write client review note..."
                    value={commentDraft}
                    onChange={(e) => setCommentDraft(e.target.value)}
                  />
                  <Button
                    size="sm"
                    variant="primary"
                    disabled={!commentDraft.trim()}
                    onClick={() => void handlePostComment('note')}
                  >
                    Post Client Comment
                  </Button>
                </Stack>
              )}
            </Stack>
          </SectionBlock>
        </ScrollArea>

        <TaskTransitionDialog
          open={Boolean(pendingTransition)}
          onOpenChange={(o) => {
            if (!o) setPendingTransition(null);
          }}
          taskCode={cDetail.task_code}
          taskName={cDetail.task_name}
          targetStatus={pendingTransition?.to ?? ''}
          actionLabel={pendingTransition?.action ?? ''}
          actedAsLabel={formatActedAsLabel(
            pendingTransition?.acted_as,
            pendingTransition?.on_behalf,
          )}
          requiresComment={Boolean(pendingTransition?.requires_comment)}
          requiresVersion={Boolean(pendingTransition?.requires_version)}
          versions={clientVersions}
          onSubmit={async (payload) => {
            if (pendingTransition) {
              await executeTransition(pendingTransition, payload);
            }
          }}
        />
      </div>
    );
  }

  // Internal Full View: one panel, edits kept as a draft until Save.
  const full: TaskDetailOut = detail;
  const myCaps = full.my_capacities ?? [];
  const canEditFields = canPerformOnTask(auth, 'task.edit_fields', myCaps);
  const canEditSchedule = canPerformOnTask(auth, 'task.edit_schedule', myCaps);
  const canAssign = canPerformOnTask(auth, 'task.assign', myCaps);
  const canEditDeps = canPerformOnTask(auth, 'task.dependencies', myCaps);
  const canShareClient = canPerformOnTask(auth, 'task.share_client', myCaps);
  const canShowAllDepts =
    auth?.user.role_name === 'admin' || auth?.permissions['task.assign'] === 'all';

  const saved = savedFields(full);
  const draft = { ...saved, ...edits };
  const changedFields = (Object.keys(edits) as (keyof TaskFields)[]).filter(
    (k) => edits[k] !== saved[k],
  );
  const savedAssignees = (role: AssignRole) =>
    (full.assignments ?? []).filter((a) => a.assignment_role === role).map((a) => a.user_id);
  const changedRoles = (Object.keys(assignEdits) as AssignRole[]).filter(
    (role) => !sameIds(assignEdits[role] ?? [], savedAssignees(role)),
  );
  const changed = [...changedFields, ...changedRoles];
  const edit = (patch: Partial<TaskFields>) => setEdits((e) => ({ ...e, ...patch }));
  const discard = () => {
    setEdits({});
    setAssignEdits({});
  };

  /** Everything is sent together, and the notify question is asked once, at the end. */
  const save = async () => {
    if (changed.length === 0) return;
    setConflictMsg(null);
    setSaving(true);
    try {
      const datesChanged = changedFields.some(
        (k) => k === 'ideal_start_date' || k === 'ideal_finish_date',
      );
      const notify = await askNotify(datesChanged || changedRoles.length > 0);
      if (changedFields.length > 0) {
        await apiClient.patchTask(
          taskId,
          {
            ...Object.fromEntries(changedFields.map((k) => [k, draft[k]])),
            expected_updated_at: full.updated_at,
          },
          activeProjectUuid,
          notify ?? 'none',
        );
      }
      if (changedRoles.length > 0) {
        const next = PEOPLE_ROLES.flatMap(({ role }) =>
          assignForRole(role).map((uid) => ({ user_id: uid, assignment_role: role })),
        );
        await apiClient.putTaskAssignments(taskId, next, activeProjectUuid, notify ?? 'none');
      }
      // Keep the draft on screen until the saved task is back, so nothing flickers to old values.
      await invalidateTask();
      discard();
      flashSaved();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Update failed';
      if (msg.toLowerCase().includes('conflict') || msg.toLowerCase().includes('modified')) {
        setConflictMsg(msg);
      } else {
        toast.push('danger', msg);
      }
    } finally {
      setSaving(false);
    }
  };

  const assignForRole = (role: AssignRole) => assignEdits[role] ?? savedAssignees(role);
  const updateAssignmentsRole = (role: AssignRole, nextIds: string[]) =>
    setAssignEdits((e) => ({ ...e, [role]: nextIds }));

  type Dep = { upstream_task_id: string; threshold: 'APP' | 'PUBLISHED' | 'ANY_STATUS'; from_entity_link: boolean };
  const depsOf = (t: TaskDetailOut): Dep[] =>
    (t.dependencies ?? []).map((x) => ({
      upstream_task_id: x.upstream_task_id,
      threshold: (x.threshold ?? 'APP') as Dep['threshold'],
      from_entity_link: Boolean(x.from_entity_link),
    }));
  /** In: what this task waits for. Out: tasks that wait for this one (their own list changes). */
  const changeDependency = async (side: 'in' | 'out', otherId: string, add: boolean) => {
    try {
      if (side === 'in') {
        const rest = depsOf(full).filter((d) => d.upstream_task_id !== otherId);
        const next = add
          ? [...rest, { upstream_task_id: otherId, threshold: depThreshold, from_entity_link: false }]
          : rest;
        await apiClient.putTaskDependencies(taskId, next, activeProjectUuid);
      } else {
        const other = await apiClient.getTask(otherId, activeProjectUuid);
        if (!isFullTaskDetail(other)) throw new Error('That task cannot be changed here');
        const rest = depsOf(other).filter((d) => d.upstream_task_id !== taskId);
        const next = add
          ? [...rest, { upstream_task_id: taskId, threshold: depThreshold, from_entity_link: false }]
          : rest;
        await apiClient.putTaskDependencies(otherId, next, activeProjectUuid);
        await queryClient.invalidateQueries({ queryKey: ['task', activeProjectUuid, otherId] });
      }
      setDepPicker(null);
      setDepTargetId('');
      await invalidateTask();
      flashSaved();
    } catch (err) {
      toast.push('danger', err instanceof Error ? err.message : 'Dependency rejected');
    }
  };

  const overdue = isOverdueDate(draft.ideal_finish_date, full.status);
  const visibleTransitions = (full.allowed_transitions ?? []).filter(
    (opt) => !isHiddenAdminTransition(opt),
  );
  const inIds = new Set((full.dependencies ?? []).map((d) => d.upstream_task_id));
  const outIds = new Set((full.downstream ?? []).map((d) => d.task_id));
  const candidates = (depCandidateResp?.items ?? []).filter(
    (c) => c.id !== taskId && !(depPicker === 'in' ? inIds : outIds).has(c.id),
  );

  const depColumn = (side: 'in' | 'out') => {
    const rows =
      side === 'in'
        ? (full.dependencies ?? []).map((d) => ({
            id: d.upstream_task_id,
            code: d.upstream_task_code,
            status: d.upstream_status ?? 'WTG',
            threshold: d.threshold,
            satisfied: d.satisfied,
            viaLink: Boolean(d.from_entity_link),
          }))
        : (full.downstream ?? []).map((d) => ({
            id: d.task_id,
            code: d.upstream_task_code,
            status: d.upstream_status ?? 'WTG',
            threshold: null,
            satisfied: true,
            viaLink: false,
          }));
    return (
      <div className="org-tdet__depcol" aria-label={side === 'in' ? 'Depends on' : 'Needed by'}>
        <div className="org-tdet__depcol-head">
          <strong>{side === 'in' ? 'In' : 'Out'}</strong>
          <Text size="sm" variant="muted">
            {side === 'in' ? 'waits for' : 'needed by'}
          </Text>
          <span className="org-xpage__grow" />
          {canEditDeps && (
            <Button
              size="sm"
              variant="icon"
              aria-label={side === 'in' ? 'Add task this one waits for' : 'Add task that waits for this one'}
              title="Add dependency"
              onClick={() => {
                setDepTargetId('');
                setDepPicker(depPicker === side ? null : side);
              }}
            >
              <Icon name="plus" size="sm" />
            </Button>
          )}
        </div>
        {depPicker === side && (
          <div className="org-tdet__dep-add">
            <Select
              ariaLabel={side === 'in' ? 'Upstream task' : 'Downstream task'}
              value={depTargetId}
              onChange={setDepTargetId}
              placeholder="Select task…"
              options={candidates.map((c) => ({ value: c.id, label: `${c.task_code} (${c.status})` }))}
            />
            <Select
              ariaLabel="Dependency threshold"
              value={depThreshold}
              onChange={(v) => setDepThreshold(v as Dep['threshold'])}
              options={[
                { value: 'APP', label: 'When approved' },
                { value: 'PUBLISHED', label: 'When published' },
                { value: 'ANY_STATUS', label: 'Any status' },
              ]}
            />
            <Button
              size="sm"
              variant="primary"
              disabled={!depTargetId}
              onClick={() => void changeDependency(side, depTargetId, true)}
            >
              Add
            </Button>
          </div>
        )}
        {rows.length === 0 ? (
          <Text size="sm" variant="muted">
            None
          </Text>
        ) : (
          rows.map((r) => (
            <div key={r.id} className="org-tdet__row-box">
              <button
                type="button"
                className="org-tdet__linkbtn"
                onClick={() => onSelectTask?.(r.id)}
              >
                <span className="org-tdet__mono">{r.code}</span>
                <StatusChip status={r.status} compact />
                {r.threshold && <Badge tone={r.satisfied ? 'success' : 'warning'}>{r.threshold}</Badge>}
                {r.viaLink && <Badge tone="info">via link</Badge>}
              </button>
              {canEditDeps && (
                <Button
                  size="sm"
                  variant="icon"
                  aria-label={`Remove dependency ${r.code}`}
                  onClick={() => void changeDependency(side, r.id, false)}
                >
                  <Icon name="close" size="sm" />
                </Button>
              )}
            </div>
          ))
        )}
      </div>
    );
  };

  return (
    <div
      className={`org-tdet${compact ? ' org-tdet--compact' : ''}`}
      data-ui="task-detail"
      data-task-id={full.id}
    >
      {(scheduleWarnings ?? []).length > 0 && (
        <Banner severity="warning" title="Outside activation period">
          <ul className="org-tdet__warn-list" data-ui="task-activation-warnings">
            {(scheduleWarnings ?? []).map((w) => (
              <li key={`${w.kind}:${w.target_id}`}>{w.message}</li>
            ))}
          </ul>
        </Banner>
      )}
      <div className="org-tdet__hdr">
        <div className="org-review__info org-tdet__info">
          <div className="org-review__info-head">
            <div className="org-review__info-text">
              <span className="org-review__etched">{full.task_code}</span>
              <span className="org-tdet__title" title={full.task_name}>
                {full.task_name}
              </span>
              <span className="org-tdet__context">
                <DepartmentTag
                  id={full.department_id}
                  name={full.department_name}
                  color={full.department_color}
                  className="org-tdet__dept"
                />
                <button
                  type="button"
                  className="org-tdet__entity"
                  title="Open entity in the Entities browser"
                  onClick={() => navigate(`/entities?task=${full.id}`)}
                >
                  {full.entity_name}
                </button>
                {full.parent_entity_type && <Badge tone="accent">{full.parent_entity_type}</Badge>}
              </span>
            </div>
            <div className="org-tdet__info-side">
              <StatusMenu task={full} compact={false} />
              {(full.product?.versions ?? []).length > 0 && (
                <Button
                  size="sm"
                  variant="icon"
                  aria-label="Download product (.zip)"
                  title="Download the master (or latest) version as .zip"
                  onClick={() => downloadUrl(apiClient.taskDownloadUrl(full.id, activeProjectUuid))}
                >
                  <Icon name="download" size="sm" />
                </Button>
              )}
              {canShareClient && (
                <Button
                  size="sm"
                  variant="icon"
                  aria-label="Share with client"
                  title={
                    (full.shared_studio_ids?.length ?? 0) > 0
                      ? `Shared with ${full.shared_studio_ids?.length} client(s)`
                      : 'Share with client'
                  }
                  pressed={(full.shared_studio_ids?.length ?? 0) > 0}
                  onClick={() => setShareOpen(true)}
                >
                  <Icon name="send" size="sm" />
                </Button>
              )}
              {onClose && (
                <Button size="sm" variant="icon" aria-label="Close task detail" onClick={onClose}>
                  <Icon name="close" size="sm" />
                </Button>
              )}
            </div>
          </div>
          <div className="org-review__meta">
            {full.blocked_upstream && (
              <span title="An upstream dependency is currently unmet">
                <Badge tone="danger">Blocked</Badge>
              </span>
            )}
            {myCaps.length > 0 && <CapacityBadgeList capacities={myCaps} />}
            {savedNotice && <Badge tone="success">Saved</Badge>}
            {activeProjectUuid && <WatchToggle project={activeProjectUuid} target={full.id} />}
          </div>
        </div>

        <div className="org-tdet__levers">
          <div className="org-review__priority">
            <span className="org-review__etched">Priority</span>
            <PrioritySegmented
              size="sm"
              ariaLabel="Task priority"
              value={toPriorityLevel(draft.priority)}
              levels={['normal', 'high', 'critical']}
              disabled={!canEditFields}
              onChange={(p) => edit({ priority: p === 'critical' ? 'stopper' : p })}
            />
          </div>
          <div className="org-review__priority">
            <span className="org-review__etched">Gantt colour</span>
            <PastelPicker
              ariaLabel="Gantt colour"
              value={draft.color}
              disabled={!canEditFields}
              followLabel="Project colour"
              followColor={projectPastel}
              onChange={(color) => edit({ color })}
            />
          </div>
        </div>

        {conflictMsg && (
          <Banner severity="warning">
            <span>{conflictMsg}</span>
            <Button size="sm" onClick={() => void refetch()}>
              Reload
            </Button>
          </Banner>
        )}

        {visibleTransitions.length > 0 && (
          <div className="org-tdet__actions" aria-label="Workflow actions">
            {visibleTransitions.map((opt) => {
              const actedLabel = formatActedAsLabel(opt.acted_as, opt.on_behalf);
              return (
                <Button
                  key={`${opt.to}-${opt.action}`}
                  size="sm"
                  variant={
                    opt.to === 'APP'
                      ? 'success'
                      : opt.to === 'RTK'
                        ? 'danger'
                        : opt.to === 'IP' || opt.to.startsWith('P_')
                          ? 'primary'
                          : 'default'
                  }
                  onClick={() => handleTransitionClick(opt)}
                >
                  {actedLabel ? `${opt.action} ${actedLabel}` : opt.action}
                </Button>
              );
            })}
          </div>
        )}
      </div>

      <ScrollArea className="org-tdet__scroll">
        <div className="org-tdet__overview">
          <section className="org-tdet__block">
            <h3 className="org-tdet__block-title">People</h3>
            <div className="org-tdet__people">
              {PEOPLE_ROLES.map(({ role, label, placeholder }) => {
                const assigned: AssigneeView[] = assignForRole(role).flatMap((uid) => {
                  const kept = (full.assignments ?? []).find(
                    (a) => a.assignment_role === role && a.user_id === uid,
                  );
                  const u = kept ?? users.find((x) => x.id === uid);
                  if (!u) return [];
                  return [
                    {
                      user_id: uid,
                      username: u.username,
                      full_name: u.full_name,
                      avatar_file: u.avatar_file ?? null,
                    },
                  ];
                });
                return (
                  <div key={role} className="org-tdet__people-row" data-role={role}>
                    <span className="org-tdet__role-label">{label}</span>
                    <div className="org-tdet__people-list">
                      {assigned.length === 0 ? (
                        <span className="org-tdet__unassigned">Unassigned</span>
                      ) : (
                        assigned.map((a) => (
                          <span key={a.user_id} className="org-tdet__person">
                            <Avatar
                              username={a.username}
                              fullName={a.full_name}
                              avatarUrl={
                                a.avatar_file
                                  ? apiClient.userAvatarUrl(a.user_id, activeProjectUuid)
                                  : null
                              }
                              size="sm"
                            />
                            <span className="org-tdet__person-text">
                              <span className="org-tdet__person-name">{a.full_name}</span>
                              <span className="org-tdet__person-user">@{a.username}</span>
                            </span>
                          </span>
                        ))
                      )}
                      {canViewUsers && canAssign && (
                        <UserPicker
                          ariaLabel={`Assign ${label.toLowerCase()}`}
                          users={userOptions}
                          selectedIds={assignForRole(role)}
                          departmentId={full.department_id}
                          canShowAll={canShowAllDepts}
                          placeholder={placeholder}
                          onChange={(ids) => updateAssignmentsRole(role, ids)}
                          trigger={
                            <Button size="sm" aria-label={`Edit ${label.toLowerCase()}`}>
                              <Icon name={assigned.length === 0 ? 'plus' : 'pencil'} size="sm" />
                              {assigned.length === 0 ? 'Assign' : 'Edit'}
                            </Button>
                          }
                        />
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          <section className="org-tdet__block">
            <h3 className="org-tdet__block-title">Schedule &amp; bid</h3>
            <div className="org-tdet__grid3">
              <label className="org-tdet__field">
                <Text size="sm" variant="muted">
                  Start
                </Text>
                <DatePicker
                  ariaLabel="Planned start date"
                  placeholder="Set start"
                  disabled={!canEditSchedule}
                  value={draft.ideal_start_date ?? ''}
                  max={draft.ideal_finish_date || null}
                  onChange={(v) => edit({ ideal_start_date: v ?? null })}
                />
              </label>
              <label className="org-tdet__field">
                <Text size="sm" variant="muted">
                  Finish
                </Text>
                <DatePicker
                  ariaLabel="Planned finish date"
                  placeholder="Set finish"
                  disabled={!canEditSchedule}
                  value={draft.ideal_finish_date ?? ''}
                  min={draft.ideal_start_date || null}
                  error={overdue}
                  onChange={(v) => edit({ ideal_finish_date: v ?? null })}
                />
              </label>
              <label className="org-tdet__field">
                <Text size="sm" variant="muted">
                  Bid hours
                  {full.bid_days !== null && full.bid_days !== undefined ? ` (${full.bid_days}d)` : ''}
                </Text>
                <NumberField
                  ariaLabel="Bid hours"
                  disabled={!canEditFields}
                  value={draft.bid_hours}
                  min={0}
                  max={10000}
                  step={1}
                  precision={1}
                  onChange={(v) => edit({ bid_hours: v })}
                />
              </label>
            </div>
          </section>

          <section className="org-tdet__block">
            <h3 className="org-tdet__block-title">Description</h3>
            <TextArea
              aria-label="Task description"
              rows={3}
              disabled={!canEditFields}
              value={draft.description}
              onChange={(e) => edit({ description: e.target.value })}
            />
            <div className="org-tdet__checks">
              <Checkbox
                label="Lead review"
                checked={draft.needs_lead_review}
                disabled={!canEditFields}
                onChange={(v) => edit({ needs_lead_review: v })}
              />
              <Checkbox
                label="Sup review"
                checked={draft.needs_sup_review}
                disabled={!canEditFields}
                onChange={(v) => edit({ needs_sup_review: v })}
              />
              <Checkbox
                label="Client review"
                checked={draft.needs_client_review}
                disabled={!canEditFields}
                onChange={(v) => edit({ needs_client_review: v })}
              />
            </div>
          </section>

          <section className="org-tdet__block">
            <h3 className="org-tdet__block-title">Dependencies</h3>
            <div className="org-tdet__deps">
              {depColumn('in')}
              {depColumn('out')}
            </div>
          </section>
        </div>
      </ScrollArea>

      {(canEditFields || canEditSchedule || canAssign) && (
        <div className="org-tdet__savebar" data-dirty={changed.length > 0 ? 'true' : undefined}>
          <Text size="sm" variant="muted">
            {changed.length === 0
              ? 'No changes'
              : `${changed.length} unsaved change${changed.length === 1 ? '' : 's'}`}
          </Text>
          <span className="org-xpage__grow" />
          <Button size="sm" disabled={changed.length === 0 || saving} onClick={discard}>
            Discard
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={changed.length === 0 || saving}
            onClick={() => void save()}
          >
            {saving ? 'Saving…' : 'Save'}
          </Button>
        </div>
      )}

      <TaskTransitionDialog
        open={Boolean(pendingTransition)}
        onOpenChange={(o) => {
          if (!o) setPendingTransition(null);
        }}
        taskCode={full.task_code}
        taskName={full.task_name}
        targetStatus={pendingTransition?.to ?? ''}
        actionLabel={pendingTransition?.action ?? ''}
        actedAsLabel={formatActedAsLabel(pendingTransition?.acted_as, pendingTransition?.on_behalf)}
        requiresComment={Boolean(pendingTransition?.requires_comment)}
        requiresVersion={Boolean(pendingTransition?.requires_version)}
        versions={full.product?.versions ?? []}
        defaultVersionId={full.latest_version_id}
        onSubmit={async (payload) => {
          if (pendingTransition) {
            await executeTransition(pendingTransition, payload);
          }
        }}
      />

      <ShareWithClientDialog
        open={shareOpen}
        onOpenChange={setShareOpen}
        taskId={full.id}
        taskCode={full.task_code}
        studios={studios}
        versions={full.product?.versions ?? []}
        initialStudioIds={full.shared_studio_ids ?? []}
        onShared={() => void invalidateTask()}
      />
    </div>
  );
}
