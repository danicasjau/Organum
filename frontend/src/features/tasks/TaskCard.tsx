import { useRef, type DragEvent, type ReactNode } from 'react';
import {
  Avatar,
  Badge,
  CapacityBadgeList,
  PriorityFlag,
  toPriorityLevel,
} from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { apiClient, type TaskListItemOut } from '../../lib/api/client';
import { DepartmentTag } from '../departments/DepartmentTag';
import { useProjectStore } from '../project/projectStore';
import { TaskUnreadDot } from '../reviews/TaskUnreadDot';
import { isOverdueDate } from './taskHelpers';
import './TaskCard.css';
import { StatusMenu } from './statusChange';

function Progress({ logged, bid }: { logged: number; bid: number | null | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  const pct = bid && bid > 0 ? Math.min(100, Math.round((logged / bid) * 100)) : 0;
  useCssVarRef(ref, '--tcard-fill', `${pct}%`);
  return (
    <div className="org-tcard__progress" title={`${logged}h / ${bid ?? 0}h`} aria-hidden="true">
      <div ref={ref} className="org-tcard__progress-fill" />
    </div>
  );
}

/**
 * One task "square" shared by Kanban and Matrix so both show the same facts:
 * title + status, entity · department · studio, priority, artists, due date,
 * blocked/capacity badges and logged-time progress.
 */
export function TaskCard({
  task,
  selected = false,
  studio,
  hideEntity = false,
  hideDepartment = false,
  draggable = false,
  compact = false,
  onSelect,
  onDragStart,
  footer,
}: {
  task: TaskListItemOut;
  selected?: boolean;
  /** Studio/company of the primary artist, when known. */
  studio?: string | null;
  /** Matrix rows already name the entity. */
  hideEntity?: boolean;
  /** Matrix columns already name the department. */
  hideDepartment?: boolean;
  draggable?: boolean;
  /** Fixed-height variant for dense grids (no task code line). */
  compact?: boolean;
  onSelect: () => void;
  onDragStart?: (e: DragEvent<HTMLDivElement>) => void;
  footer?: ReactNode;
}) {
  const projectUuid = useProjectStore((s) => s.activeProjectUuid);
  const overdue = isOverdueDate(task.ideal_finish_date, task.status);
  const artists = (task.assignments ?? []).filter((a) => a.assignment_role === 'artist');
  const others = (task.assignments ?? []).filter((a) => a.assignment_role !== 'artist');
  const people = [...artists, ...others].slice(0, 4);
  const prio = toPriorityLevel(task.priority);
  return (
    <div
      role="button"
      tabIndex={0}
      draggable={draggable}
      className="org-tcard"
      data-task-id={task.id}
      data-selected={selected ? 'true' : undefined}
      data-blocked={task.blocked_upstream ? 'true' : undefined}
      data-compact={compact ? 'true' : undefined}
      title={`${task.task_code} — ${task.task_name || task.name}`}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      onDragStart={onDragStart}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onSelect();
        }
      }}
    >
      <div className="org-tcard__top">
        <span className="org-tcard__title">
          <TaskUnreadDot
            taskId={task.id}
            feedbackAt={task.last_feedback_at}
            by={task.last_feedback_by}
          />
          {task.task_name || task.name}
        </span>
        <StatusMenu task={task} />
      </div>
      {(!hideEntity || !hideDepartment || studio) && (
      <div className="org-tcard__context">
        {!hideEntity && <span className="org-tcard__entity">{task.entity_name}</span>}
        {!hideDepartment && (
          <DepartmentTag
            id={task.department_id}
            name={task.department_name}
            color={task.department_color}
            label={task.department_short_code || task.department_name}
          />
        )}
        {studio && (
          <span className="org-tcard__studio" title="Studio">
            {studio}
          </span>
        )}
      </div>
      )}
      <div className="org-tcard__foot">
        <span className="org-tcard__people">
          {people.length === 0 ? (
            <span className="org-tcard__muted">Unassigned</span>
          ) : (
            people.map((a) => (
              <Avatar
                key={`${a.user_id}-${a.assignment_role}`}
                username={a.username}
                fullName={a.full_name}
                avatarUrl={a.avatar_file ? apiClient.userAvatarUrl(a.user_id, projectUuid) : null}
                size="sm"
              />
            ))
          )}
        </span>
        {prio !== 'normal' && <PriorityFlag priority={prio} />}
        <span className="org-tcard__due" data-overdue={overdue ? 'true' : undefined}>
          {task.ideal_finish_date ? task.ideal_finish_date.slice(5) : '—'}
        </span>
      </div>
      {(task.blocked_upstream || (task.my_capacities ?? []).length > 0) && (
        <div className="org-tcard__badges">
          {task.blocked_upstream && <Badge tone="danger">Blocked</Badge>}
          <CapacityBadgeList capacities={task.my_capacities ?? []} />
        </div>
      )}
      <Progress logged={task.logged_hours ?? 0} bid={task.bid_hours} />
      {footer}
      {!compact && <span className="org-tcard__code">{task.task_code}</span>}
    </div>
  );
}
