import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Badge, Banner, Button, Checkbox, Select, Text, useToast } from '../../components/ui';
import { errorText, v04, type NotificationRow } from '../../lib/api/v04';
import { AuthenticatedShell } from '../auth/AuthenticatedShell';
import { activateProject, useProjectCards } from '../project/projectMode';
import { useProjectStore } from '../project/projectStore';
import { useTasksStore } from '../tasks/tasksStore';
import '../project/project.css';

export const TYPE_LABELS: Record<string, string> = {
  comment: 'Comments',
  status: 'Task status',
  dates: 'Task dates',
  assignment: 'Task assignment',
  mention: 'Mentions',
  guest_comment: 'Guest comments',
  share_expiry: 'Share link expiry',
  cost_alert: 'Cost alerts',
};

export function NotificationsPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const active = useProjectStore((s) => s.activeProjectUuid);
  const { data: cards = [] } = useProjectCards();
  const [project, setProject] = useState('');
  const [type, setType] = useState('');
  const [unread, setUnread] = useState(false);
  const [settings, setSettings] = useState(false);
  const query = new URLSearchParams({
    ...(project ? { project_uuid: project } : {}),
    ...(type ? { type } : {}),
    ...(unread ? { unread: 'true' } : {}),
  }).toString();
  const { data = [], error } = useQuery({
    queryKey: ['notifications', 'list', query],
    queryFn: () => v04.notifications(query ? `?${query}` : ''),
  });
  const prefs = useQuery({
    queryKey: ['notifications', 'prefs'],
    queryFn: () => v04.notifyPrefs(),
    enabled: settings,
  }).data;
  const run = async (job: () => Promise<unknown>) => {
    try {
      await job();
    } catch (e) {
      toast.push('danger', errorText(e));
    }
    await queryClient.invalidateQueries({ queryKey: ['notifications'] });
  };
  const open = (n: NotificationRow) =>
    run(async () => {
      await v04.markRead([n.id]);
      if (n.project_uuid !== active) await activateProject(n.project_uuid);
      if (n.task_id) {
        useTasksStore.getState().setSelectedTaskId(n.task_id, true);
        navigate('/tasks');
      } else if (n.link.startsWith('/')) navigate(n.link);
    });
  const title = (uuid: string) => cards.find((c) => c.uuid === uuid)?.title ?? '';
  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText="Notifications">
      <div className="org-xpage">
        <div className="org-xpage__bar">
          <Select
            ariaLabel="Project"
            value={project}
            options={[
              { value: '', label: 'All projects' },
              ...cards.map((c) => ({ value: c.uuid, label: c.title })),
            ]}
            onChange={setProject}
          />
          <Select
            ariaLabel="Type"
            value={type}
            options={[
              { value: '', label: 'All types' },
              ...Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label })),
            ]}
            onChange={setType}
          />
          <Checkbox label="Unread only" checked={unread} onChange={setUnread} />
          <span className="org-xpage__grow" />
          <Button onClick={() => void run(() => v04.markRead([], true))}>Mark all read</Button>
          <Button pressed={settings} onClick={() => setSettings(!settings)}>
            Settings
          </Button>
        </div>
        {error && <Banner severity="danger">{errorText(error)}</Banner>}
        {settings && prefs && (
          <div className="org-xbox">
            <Text variant="accent">Notify me about</Text>
            <div className="org-xpage__bar">
              {Object.entries(prefs.types).map(([k, on]) => (
                <Checkbox
                  key={k}
                  label={TYPE_LABELS[k] ?? k}
                  checked={on}
                  onChange={(v) => void run(() => v04.putNotifyPref(`type:${k}`, v))}
                />
              ))}
            </div>
            <Text variant="accent">Projects (untick to mute)</Text>
            <div className="org-xpage__bar">
              {prefs.projects.map((p) => (
                <Checkbox
                  key={p.uuid}
                  label={p.title}
                  checked={p.enabled}
                  onChange={(v) => void run(() => v04.putNotifyPref(`project:${p.uuid}`, v))}
                />
              ))}
            </div>
          </div>
        )}
        {data.length === 0 && !error && <Text variant="muted">Nothing here.</Text>}
        <div className="org-xlist">
          {data.map((n) => (
            <button
              key={n.id}
              type="button"
              className="org-xlist__row"
              onClick={() => void open(n)}
            >
              {!n.read && <Badge tone="accent">New</Badge>}
              <strong>{n.title}</strong>
              <Text variant="muted">{n.body.slice(0, 140)}</Text>
              <span className="org-xpage__grow" />
              <Text variant="muted">
                {title(n.project_uuid)} · {n.actor} · {new Date(n.created_at).toLocaleString()}
              </Text>
            </button>
          ))}
        </div>
      </div>
    </AuthenticatedShell>
  );
}
