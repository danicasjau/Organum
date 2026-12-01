import { useQueryClient } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  ContextMenu,
  type MenuEntry,
  Select,
  StatusChip,
  Text,
  useToast,
} from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import {
  apiClient,
  type ClientProductOut,
  type ProductVersionOut,
  type TaskListItemOut,
  type UserOut,
} from '../../lib/api/client';
import { useProjectStore } from '../project/projectStore';
import { ALL_WORKFLOW_STATUSES } from './taskHelpers';
import { useTasksStore, type KanbanSwimlane } from './tasksStore';
import { hideMenu, useHidden } from './hiddenItemsStore';
import { TaskCard } from './TaskCard';
import { TaskTransitionDialog } from './TaskTransitionDialog';
import './KanbanView.css';

function KanbanCard({
  task,
  selected,
  studio,
  onSelect,
  onDragStartTask,
  menu = [],
}: {
  menu?: ReadonlyArray<MenuEntry>;
  task: TaskListItemOut;
  selected: boolean;
  studio?: string | null;
  onSelect: () => void;
  onDragStartTask: (task: TaskListItemOut) => void;
}) {
  return (
    <ContextMenu items={menu}>
      <span className="org-ctx-contents">
        <TaskCard
          task={task}
          selected={selected}
          studio={studio}
          draggable
          onSelect={onSelect}
          onDragStart={(e) => {
            e.dataTransfer.setData('text/plain', task.id);
            e.dataTransfer.effectAllowed = 'move';
            onDragStartTask(task);
          }}
        />
      </span>
    </ContextMenu>
  );
}

function VirtualKanbanColumn({
  status,
  tasks,
  selectedTaskId,
  dragOver,
  onSelectTask,
  onDragStartTask,
  onDragOverCol,
  onDropCol,
  studioOf,
  headerMenu,
  cardMenu,
}: {
  headerMenu: ReadonlyArray<MenuEntry>;
  cardMenu: (task: TaskListItemOut) => ReadonlyArray<MenuEntry>;
  studioOf: (task: TaskListItemOut) => string | null;
  status: string;
  tasks: ReadonlyArray<TaskListItemOut>;
  selectedTaskId: string | null;
  dragOver: boolean;
  onSelectTask: (id: string) => void;
  onDragStartTask: (task: TaskListItemOut) => void;
  onDragOverCol: (status: string | null) => void;
  onDropCol: (status: string, taskId: string) => void;
}) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const vizer = useVirtualizer({
    count: tasks.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => 150,
    overscan: 6,
  });

  return (
    <div
      className="org-kanban__col"
      data-status={status}
      data-drop-active={dragOver ? 'true' : undefined}
      onDragOver={(e) => {
        e.preventDefault();
        onDragOverCol(status);
      }}
      onDragLeave={() => onDragOverCol(null)}
      onDrop={(e) => {
        e.preventDefault();
        onDragOverCol(null);
        const taskId = e.dataTransfer.getData('text/plain');
        if (taskId) onDropCol(status, taskId);
      }}
    >
      <ContextMenu items={headerMenu}>
        <div className="org-kanban__col-hdr">
          <StatusChip status={status} compact />
          <Badge tone="neutral">{tasks.length}</Badge>
        </div>
      </ContextMenu>
      <div ref={scrollRef} className="org-kanban__col-body">
        <VirtualInnerContainer totalSize={vizer.getTotalSize()}>
          {vizer.getVirtualItems().map((vRow) => {
            const task = tasks[vRow.index]!;
            return (
              <VirtualCardSlot
                key={task.id}
                start={vRow.start}
                index={vRow.index}
                measure={vizer.measureElement}
              >
                <KanbanCard
                  task={task}
                  menu={cardMenu(task)}
                  studio={studioOf(task)}
                  selected={task.id === selectedTaskId}
                  onSelect={() => onSelectTask(task.id)}
                  onDragStartTask={onDragStartTask}
                />
              </VirtualCardSlot>
            );
          })}
        </VirtualInnerContainer>
      </div>
    </div>
  );
}

function VirtualInnerContainer({
  totalSize,
  children,
}: {
  totalSize: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useCssVarRef(ref, '--kv-total-h', `${totalSize}px`);
  return (
    <div ref={ref} className="org-kanban__vlist">
      {children}
    </div>
  );
}

function VirtualCardSlot({
  start,
  index,
  measure,
  children,
}: {
  start: number;
  index?: number;
  measure?: (el: Element | null) => void;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useCssVarRef(ref, '--kv-offset', `${start}px`);
  return (
    <div
      ref={(el) => {
        ref.current = el;
        measure?.(el);
      }}
      data-index={index}
      className="org-kanban__vrow"
    >
      {children}
    </div>
  );
}

export function KanbanView({
  tasks: allTasks,
  users = [],
  selectedTaskId,
  onSelectTask,
}: {
  /** Used for the studio label on cards and the person filter. */
  users?: ReadonlyArray<UserOut>;
  tasks: ReadonlyArray<TaskListItemOut>;
  selectedTaskId: string | null;
  onSelectTask: (taskId: string) => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const activeProjectUuid = useProjectStore((s) => s.activeProjectUuid);
  const [personId, setPersonId] = useState<string>('all');
  const hiddenKb = useHidden('kanban');
  const tasks = useMemo(
    () =>
      allTasks.filter(
        (t) =>
          !hiddenKb.hiddenRows.has(t.id) &&
          (personId === 'all' || (t.assignments ?? []).some((a) => a.user_id === personId)),
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [allTasks, personId, hiddenKb.count],
  );
  const visibleStatuses = ALL_WORKFLOW_STATUSES.filter((st) => !hiddenKb.hiddenCols.has(st));
  const statusMenu = (st: string) =>
    hideMenu('col', st, () => hiddenKb.hideCol(st), hiddenKb.count, hiddenKb.showAll);
  const cardMenu = (t: TaskListItemOut) =>
    hideMenu('row', t.task_code, () => hiddenKb.hideRow(t.id), hiddenKb.count, hiddenKb.showAll);
  const studioByUser = useMemo(
    () => new Map(users.map((u) => [u.id, u.company_name ?? null])),
    [users],
  );
  const studioOf = (t: TaskListItemOut): string | null => {
    const artist = (t.assignments ?? []).find((a) => a.assignment_role === 'artist');
    return artist ? (studioByUser.get(artist.user_id) ?? null) : null;
  };
  const peopleOptions = useMemo(() => {
    const ids = new Set<string>();
    for (const t of allTasks) for (const a of t.assignments ?? []) ids.add(a.user_id);
    const byId = new Map(users.map((u) => [u.id, u]));
    const opts = [...ids].map((id) => {
      const u = byId.get(id);
      const a = allTasks.flatMap((t) => t.assignments ?? []).find((x) => x.user_id === id);
      return { value: id, label: u?.full_name ?? a?.full_name ?? id };
    });
    opts.sort((x, y) => x.label.localeCompare(y.label));
    return [{ value: 'all', label: 'Everyone' }, ...opts];
  }, [allTasks, users]);
  const swimlane = useTasksStore((s) => s.kanbanSwimlane);
  const setSwimlane = useTasksStore((s) => s.setKanbanSwimlane);

  const [dragOverStatus, setDragOverStatus] = useState<string | null>(null);
  const [draggingTask, setDraggingTask] = useState<TaskListItemOut | null>(null);
  const [promptState, setPromptState] = useState<{
    task: TaskListItemOut;
    targetStatus: string;
    requiresComment: boolean;
    requiresVersion: boolean;
    versions: Array<ProductVersionOut | NonNullable<ClientProductOut['versions']>[number]>;
    actedAs: string;
  } | null>(null);

  const taskMap = useMemo(() => {
    const m = new Map<string, TaskListItemOut>();
    for (const t of tasks) m.set(t.id, t);
    return m;
  }, [tasks]);

  const byStatus = useMemo(() => {
    const buckets: Record<string, TaskListItemOut[]> = {};
    for (const st of ALL_WORKFLOW_STATUSES) buckets[st] = [];
    for (const t of tasks) {
      if (!buckets[t.status]) buckets[t.status] = [];
      buckets[t.status]!.push(t);
    }
    return buckets;
  }, [tasks]);

  const swimlaneGroups = useMemo(() => {
    if (swimlane === 'none') {
      return [{ key: 'all', label: 'All Tasks', items: tasks }];
    }
    const groups = new Map<string, { key: string; label: string; items: TaskListItemOut[] }>();
    for (const t of tasks) {
      if (swimlane === 'department') {
        const key = t.department_id;
        if (!groups.has(key)) groups.set(key, { key, label: t.department_name, items: [] });
        groups.get(key)!.items.push(t);
      } else {
        const first = t.assignments?.[0];
        const key = first ? first.user_id : 'unassigned';
        const label = first ? first.full_name : 'Unassigned';
        if (!groups.has(key)) groups.set(key, { key, label, items: [] });
        groups.get(key)!.items.push(t);
      }
    }
    return Array.from(groups.values()).sort((a, b) => a.label.localeCompare(b.label));
  }, [tasks, swimlane]);

  const invalidateTasks = async (taskId: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tasks', activeProjectUuid] }),
      queryClient.invalidateQueries({ queryKey: ['task', activeProjectUuid, taskId] }),
      queryClient.invalidateQueries({ queryKey: ['review-queue', activeProjectUuid] }),
      queryClient.invalidateQueries({ queryKey: ['my-tasks', activeProjectUuid] }),
    ]);
  };

  const handleDropToStatus = async (targetStatus: string, taskId: string) => {
    const task = taskMap.get(taskId) ?? draggingTask;
    setDraggingTask(null);
    if (!task || task.status === targetStatus) return;

    try {
      const det = await apiClient.getTask(task.id, activeProjectUuid);
      const match = (det.allowed_transitions ?? []).find((opt) => opt.to === targetStatus);
      if (!match) {
        toast.push(
          'danger',
          `Cannot move ${task.task_code} directly from ${task.status} to ${targetStatus}`,
        );
        return;
      }
      if (match.requires_comment || match.requires_version) {
        setPromptState({
          task,
          targetStatus,
          requiresComment: match.requires_comment,
          requiresVersion: match.requires_version,
          versions: det.product?.versions ?? [],
          actedAs: match.acted_as,
        });
        return;
      }
      await apiClient.transitionTask(task.id, { to: targetStatus }, activeProjectUuid);
      await invalidateTasks(task.id);
      toast.push('success', `${task.task_code} -> ${targetStatus}`);
    } catch (err) {
      toast.push('danger', err instanceof Error ? err.message : 'Transition refused');
    }
  };

  return (
    <div className="org-kanban" data-ui="kanban-view">
      <div className="org-kanban__toolbar">
        <Text size="sm" variant="accent">
          Kanban ({tasks.length} tasks)
        </Text>
        <div className="org-kanban__lane-ctrl">
          {hiddenKb.count > 0 && (
            <Button size="sm" onClick={hiddenKb.showAll}>
              Show all ({hiddenKb.count})
            </Button>
          )}
          <Text size="sm" variant="muted">
            Person:
          </Text>
          <Select
            ariaLabel="Kanban person filter"
            value={personId}
            onChange={setPersonId}
            options={peopleOptions}
          />
          <Text size="sm" variant="muted">
            Swimlanes:
          </Text>
          <Select
            ariaLabel="Kanban swimlanes"
            value={swimlane}
            onChange={(v) => setSwimlane(v as KanbanSwimlane)}
            options={[
              { value: 'none', label: 'None' },
              { value: 'department', label: 'By Department' },
              { value: 'assignee', label: 'By Assignee' },
            ]}
          />
        </div>
      </div>

      {swimlane === 'none' ? (
        <div className="org-kanban__board">
          {visibleStatuses.map((st) => (
            <VirtualKanbanColumn
              key={st}
              status={st}
              tasks={byStatus[st] ?? []}
              studioOf={studioOf}
              headerMenu={statusMenu(st)}
              cardMenu={cardMenu}
              selectedTaskId={selectedTaskId}
              dragOver={dragOverStatus === st}
              onSelectTask={onSelectTask}
              onDragStartTask={setDraggingTask}
              onDragOverCol={setDragOverStatus}
              onDropCol={(target, id) => void handleDropToStatus(target, id)}
            />
          ))}
        </div>
      ) : (
        <div className="org-kanban__swim-scroll">
          {swimlaneGroups
            .filter((lane) => !hiddenKb.hiddenRows.has(`lane:${lane.key}`))
            .map((lane) => (
            <div key={lane.key} className="org-kanban__swimlane">
              <ContextMenu
                items={hideMenu(
                  'row',
                  lane.label,
                  () => hiddenKb.hideRow(`lane:${lane.key}`),
                  hiddenKb.count,
                  hiddenKb.showAll,
                )}
              >
                <div className="org-kanban__swim-hdr">
                  <Text size="sm" variant="accent">
                    {lane.label}
                  </Text>
                  <Badge tone="neutral">{lane.items.length}</Badge>
                </div>
              </ContextMenu>
              <div className="org-kanban__board org-kanban__board--lane">
                {visibleStatuses.map((st) => {
                  const laneTasks = lane.items.filter((t) => t.status === st);
                  return (
                    <div
                      key={`${lane.key}-${st}`}
                      className="org-kanban__col"
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        const taskId = e.dataTransfer.getData('text/plain');
                        if (taskId) void handleDropToStatus(st, taskId);
                      }}
                    >
                      <ContextMenu items={statusMenu(st)}>
                        <div className="org-kanban__col-hdr">
                          <StatusChip status={st} compact />
                          <Badge tone="neutral">{laneTasks.length}</Badge>
                        </div>
                      </ContextMenu>
                      <div className="org-kanban__lane-cards">
                        {laneTasks.map((t) => (
                          <KanbanCard
                            key={t.id}
                            task={t}
                            menu={cardMenu(t)}
                            studio={studioOf(t)}
                            selected={t.id === selectedTaskId}
                            onSelect={() => onSelectTask(t.id)}
                            onDragStartTask={setDraggingTask}
                          />
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      <TaskTransitionDialog
        open={Boolean(promptState)}
        onOpenChange={(o) => {
          if (!o) setPromptState(null);
        }}
        taskCode={promptState?.task.task_code ?? ''}
        taskName={promptState?.task.task_name ?? ''}
        targetStatus={promptState?.targetStatus ?? ''}
        actionLabel={`Move to ${promptState?.targetStatus ?? ''}`}
        actedAsLabel={promptState?.actedAs ?? ''}
        requiresComment={Boolean(promptState?.requiresComment)}
        requiresVersion={Boolean(promptState?.requiresVersion)}
        versions={promptState?.versions ?? []}
        defaultVersionId={promptState?.task.latest_version_id}
        onSubmit={async ({ version_id, comment }) => {
          if (!promptState) return;
          await apiClient.transitionTask(
            promptState.task.id,
            {
              to: promptState.targetStatus,
              version_id: version_id ?? null,
              comment: comment ?? null,
            },
            activeProjectUuid,
          );
          await invalidateTasks(promptState.task.id);
          toast.push('success', `${promptState.task.task_code} -> ${promptState.targetStatus}`);
        }}
      />
    </div>
  );
}
