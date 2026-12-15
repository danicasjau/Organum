import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { Popover, StatusChip, Text, useToast } from '../../components/ui';
import {
  apiClient,
  type ClientProductOut,
  type ProductVersionOut,
  type TransitionImpactOut,
  type TransitionOptionOut,
} from '../../lib/api/client';
import { hasPerm, useAuthStore } from '../auth/authStore';
import { useProjectStore } from '../project/projectStore';
import { SaveVersionDialog } from './SaveVersionDialog';
import { TaskTransitionDialog } from './TaskTransitionDialog';
import './statusChange.css';

/** What a status change needs to know about a task. */
export interface StatusTask {
  id: string;
  task_code: string;
  task_name?: string | null;
  status: string;
  latest_version_id?: string | null;
}

type AnyVersion = ProductVersionOut | NonNullable<ClientProductOut['versions']>[number];

const ACTION_LABELS: Record<string, string> = {
  force_ready: 'Force ready',
  start: 'Start',
  submit: 'Submit for review',
  approve: 'Approve',
  retake: 'Request retake',
  reopen: 'Reopen',
  hold: 'Put on hold',
  resume: 'Resume',
  move_back: 'Move back',
};

export const actionLabel = (o: Pick<TransitionOptionOut, 'action' | 'to'>): string =>
  `${ACTION_LABELS[o.action] ?? 'Move'} → ${o.to}`;

interface Prompt {
  task: StatusTask;
  option: TransitionOptionOut;
  versions: AnyVersion[];
  defaultVersionId: string | null;
  affected: TransitionImpactOut[];
}

/**
 * Changes a task's status the same way everywhere (status menu, Kanban drop): only the moves the
 * person may make, a dialog when a comment or version is needed, and a warning when tasks that
 * depend on this one would be left with an unmet dependency. Render `dialogs` once.
 */
export function useStatusChange(): {
  request: (task: StatusTask, to: string) => Promise<void>;
  saveVersion: (task: StatusTask) => void;
  dialogs: ReactNode;
} {
  const queryClient = useQueryClient();
  const toast = useToast();
  const project = useProjectStore((s) => s.activeProjectUuid);
  const canPublish = hasPerm(useAuthStore((s) => s.auth)?.permissions, 'product.publish');
  const [prompt, setPrompt] = useState<Prompt | null>(null);
  const [versionFor, setVersionFor] = useState<StatusTask | null>(null);
  const [firstVersion, setFirstVersion] = useState(false);

  const refresh = async (taskId: string) => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['tasks', project] }),
      queryClient.invalidateQueries({ queryKey: ['task', project, taskId] }),
      queryClient.invalidateQueries({ queryKey: ['review-queue', project] }),
      queryClient.invalidateQueries({ queryKey: ['my-tasks', project] }),
      queryClient.invalidateQueries({ queryKey: ['entities', project] }),
    ]);
  };

  const apply = async (
    task: StatusTask,
    to: string,
    extra: { version_id?: string | null; comment?: string | null } = {},
  ) => {
    await apiClient.transitionTask(task.id, { to, ...extra }, project);
    await refresh(task.id);
    toast.push('success', `${task.task_code} → ${to}`);
  };

  const request = async (task: StatusTask, to: string) => {
    if (task.status === to) return;
    try {
      const det = await apiClient.getTask(task.id, project);
      const option = (det.allowed_transitions ?? []).find((o) => o.to === to);
      if (!option) {
        toast.push('danger', `You cannot move ${task.task_code} from ${task.status} to ${to}`);
        return;
      }
      const affected = await apiClient.transitionImpact(task.id, to, project);
      if (option.requires_comment || option.requires_version || affected.length > 0) {
        setPrompt({
          task,
          option,
          versions: det.product?.versions ?? [],
          defaultVersionId: task.latest_version_id ?? null,
          affected,
        });
        return;
      }
      await apply(task, to);
    } catch (e) {
      toast.push('danger', e instanceof Error ? e.message : 'Status change refused');
    }
  };

  const saveVersion = (task: StatusTask) => {
    setFirstVersion(!task.latest_version_id);
    setVersionFor(task);
  };

  const dialogs = (
    <>
      <TaskTransitionDialog
        open={prompt !== null}
        onOpenChange={(o) => !o && setPrompt(null)}
        taskCode={prompt?.task.task_code ?? ''}
        taskName={prompt?.task.task_name ?? ''}
        targetStatus={prompt?.option.to ?? ''}
        actionLabel={prompt ? actionLabel(prompt.option) : ''}
        actedAsLabel={prompt?.option.acted_as ?? ''}
        requiresComment={Boolean(prompt?.option.requires_comment)}
        requiresVersion={Boolean(prompt?.option.requires_version)}
        versions={prompt?.versions ?? []}
        defaultVersionId={prompt?.defaultVersionId}
        affected={prompt?.affected ?? []}
        onSaveVersion={
          prompt && canPublish && prompt.option.requires_version
            ? () => saveVersion(prompt.task)
            : undefined
        }
        onSubmit={async ({ version_id, comment }) => {
          if (!prompt) return;
          await apply(prompt.task, prompt.option.to, {
            version_id: version_id ?? null,
            comment: comment ?? null,
          });
        }}
      />
      {versionFor && (
        <SaveVersionDialog
          open
          onOpenChange={(o) => !o && setVersionFor(null)}
          taskId={versionFor.id}
          taskCode={versionFor.task_code}
          projectUuid={project}
          isFirstVersion={firstVersion}
          onSaved={async (v) => {
            toast.push('success', `Saved ${v.label} of ${versionFor.task_code}`);
            await refresh(versionFor.id);
            if (prompt && prompt.task.id === versionFor.id) {
              const det = await apiClient.getTask(versionFor.id, project);
              setPrompt({ ...prompt, versions: det.product?.versions ?? [], defaultVersionId: v.id });
            }
          }}
        />
      )}
    </>
  );
  return { request, saveVersion, dialogs };
}

/** The status badge as a button: click it to change the status (only the moves you may make). */
export function StatusMenu({ task, compact = true }: { task: StatusTask; compact?: boolean }) {
  const project = useProjectStore((s) => s.activeProjectUuid);
  const [open, setOpen] = useState(false);
  const { request, dialogs } = useStatusChange();
  const { data, isLoading } = useQuery({
    queryKey: ['task', project, task.id],
    queryFn: () => apiClient.getTask(task.id, project),
    enabled: open,
  });
  const options = data?.allowed_transitions ?? [];
  return (
    <>
      <Popover
        open={open}
        onOpenChange={setOpen}
        trigger={
          <button
            type="button"
            className="org-statusmenu"
            aria-label={`Status ${task.status} of ${task.task_code}: change status`}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            onKeyDown={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
          >
            <StatusChip status={task.status} compact={compact} />
          </button>
        }
      >
        <div
          className="org-statusmenu__list"
          role="menu"
          aria-label={`Change status of ${task.task_code}`}
          onClick={(e) => e.stopPropagation()}
        >
          {isLoading && (
            <Text size="sm" variant="muted">
              Loading…
            </Text>
          )}
          {!isLoading && options.length === 0 && (
            <Text size="sm" variant="muted">
              You cannot change this status.
            </Text>
          )}
          {options.map((o) => (
            <button
              key={o.to}
              type="button"
              role="menuitem"
              className="org-statusmenu__item"
              onClick={() => {
                setOpen(false);
                void request(task, o.to);
              }}
            >
              <StatusChip status={o.to} compact />
              <Text size="sm">{ACTION_LABELS[o.action] ?? 'Move'}</Text>
            </button>
          ))}
        </div>
      </Popover>
      {dialogs}
    </>
  );
}
