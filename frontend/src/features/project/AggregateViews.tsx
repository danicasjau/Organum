import { useQueries } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Banner, Button, DataGrid, Spinner, Text, useToast, type DataGridColumn } from '../../components/ui';
import { apiClient, type ClientTaskListItemOut, type TaskListItemOut } from '../../lib/api/client';
import { errorText } from '../../lib/api/v04';
import { AuthenticatedShell } from '../auth/AuthenticatedShell';
import { useAuthStore } from '../auth/authStore';
import { MultiSelect } from '../cost/CostControls';
import '../cost/cost.css';
import { useTasksStore } from '../tasks/tasksStore';
import './project.css';
import { activateProject, projectsInMode, useProjectCards, useProjectMode } from './projectMode';
import { useProjectStore } from './projectStore';
import { ProjectChip } from './ShellExtras';

function useModeProjects() {
  const { data = [] } = useProjectCards();
  const mode = useProjectMode((s) => s.mode);
  const active = useProjectStore((s) => s.activeProjectUuid);
  const isSuper = useAuthStore((s) => s.auth?.is_super ?? false);
  return projectsInMode(data, mode, active, isSuper);
}

interface PageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
}

/** /entities root in aggregate mode: one main folder per project. */
export function ProjectRootsPage({ theme, onToggleTheme }: PageProps) {
  const projects = useModeProjects();
  const toast = useToast();
  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText="Entities">
      <div className="org-xpage">
        <div className="org-xlist">
          {projects.map((p) => (
            <button
              key={p.uuid}
              type="button"
              className="org-xlist__row"
              onClick={() =>
                void activateProject(p.uuid).catch((e: unknown) =>
                  toast.push('danger', errorText(e)),
                )
              }
            >
              <ProjectChip title={p.title} color={p.color} />
              <Text variant="muted">01_Production</Text>
            </button>
          ))}
        </div>
        {projects.length === 0 && <Text variant="muted">No projects.</Text>}
      </div>
    </AuthenticatedShell>
  );
}

/** Every page of one project's tasks, filtered by the server for this user. */
async function allTasks(project: string) {
  const out: (TaskListItemOut | ClientTaskListItemOut)[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 50; page++) {
    const r = await apiClient.listTasks({ limit: 200, ...(cursor ? { cursor } : {}) }, project);
    out.push(...(r.items ?? []));
    if (!r.next_cursor) break;
    cursor = r.next_cursor;
  }
  return out;
}

/** /tasks in aggregate mode: tasks of several projects with a Project column. */
export function AggregateTasksPage({ theme, onToggleTheme }: PageProps) {
  const navigate = useNavigate();
  const toast = useToast();
  const projects = useModeProjects();
  const [only, setOnly] = useState<string[]>([]);
  const shown = projects.filter((p) => only.length === 0 || only.includes(p.uuid));
  const results = useQueries({
    queries: shown.map((p) => ({
      queryKey: ['tasks', p.uuid, 'aggregate'],
      queryFn: () => allTasks(p.uuid),
    })),
  });
  const failed = shown.filter((_, i) => results[i]?.error);
  const rows = shown.flatMap((p, i) =>
    (results[i]?.data ?? []).map((t) => ({
      ...t,
      id: `${p.uuid}:${t.id}`,
      taskId: t.id,
      project: p.title,
      color: p.color,
      projectUuid: p.uuid,
    })),
  );
  const open = async (project: string, task: string) => {
    try {
      await activateProject(project);
      useTasksStore.getState().setSelectedTaskId(task, true);
      navigate('/tasks');
    } catch (e) {
      toast.push('danger', errorText(e));
    }
  };
  const text = (v: unknown) => String(v ?? '');
  const columns: DataGridColumn[] = [
    {
      key: 'project',
      header: 'Project',
      width: 180,
      renderCell: (v, r) => <ProjectChip title={String(v)} color={String(r.color)} />,
    },
    { key: 'task_code', header: 'Code', width: 220 },
    { key: 'task_name', header: 'Task', width: 220, toText: text },
    { key: 'status', header: 'Status', width: 90 },
    { key: 'priority', header: 'Priority', width: 90, toText: text },
    { key: 'ideal_start_date', header: 'Start', width: 110, toText: text },
    { key: 'ideal_finish_date', header: 'Finish', width: 110, toText: text },
    {
      key: 'taskId',
      header: '',
      width: 70,
      toText: () => '',
      renderCell: (v, r) => (
        <Button size="sm" onClick={() => void open(String(r.projectUuid), String(v))}>
          Open
        </Button>
      ),
    },
  ];
  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText="Tasks">
      <div className="org-xpage">
        <div className="org-xpage__bar">
          <MultiSelect
            label="Projects"
            options={projects.map((p) => ({ value: p.uuid, label: p.title }))}
            value={only}
            onChange={setOnly}
          />
          <Text variant="muted">{rows.length} tasks</Text>
        </div>
        {failed.length > 0 && (
          <Banner severity="warning">
            Not available: {failed.map((p) => p.title).join(', ')}
          </Banner>
        )}
        {results.some((r) => r.isLoading) && <Spinner label="Loading tasks" />}
        <div className="org-cost-grid">
          <DataGrid ariaLabel="Tasks of several projects" columns={columns} rows={rows} getRowId={(r) => String(r.id)} enableLayoutTools />
        </div>
      </div>
    </AuthenticatedShell>
  );
}
