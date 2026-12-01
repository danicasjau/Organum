import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import {
  Badge,
  Banner,
  Button,
  Checkbox,
  ConfirmDialog,
  NumberField,
  Select,
  SideNav,
  Text,
  TextArea,
  TextField,
  ViewSwitcher,
  useToast,
} from '../../components/ui';
import { errorText, roleLabel, v04, type ProjectCard } from '../../lib/api/v04';
import { AuthenticatedShell } from '../auth/AuthenticatedShell';
import { useAuthStore } from '../auth/authStore';
import { DepartmentsSettings } from '../settings/DepartmentsSettings';
import { ColorField } from './ColorField';
import { MembersMatrix } from './MembersMatrix';
import { activateProject, useProjectCards } from './projectMode';
import { useProjectStore } from './projectStore';
import './project.css';

type Section =
  | 'general'
  | 'studios'
  | 'departments'
  | 'roles'
  | 'paths'
  | 'members'
  | 'appearance'
  | 'audit';
const SECTIONS: { id: Section; label: string }[] = [
  { id: 'general', label: 'General' },
  { id: 'studios', label: 'Studios' },
  { id: 'departments', label: 'Departments' },
  { id: 'roles', label: 'Roles' },
  { id: 'paths', label: 'Paths' },
  { id: 'members', label: 'Members & permissions' },
  { id: 'appearance', label: 'Appearance' },
  { id: 'audit', label: 'Audit' },
];
const GLOBAL_SECTIONS = [
  { id: 'studios', label: 'Studios' },
  { id: 'departments', label: 'Default departments' },
  { id: 'capabilities', label: 'Role capabilities' },
  { id: 'calendar', label: 'Calendars & Gantts' },
  { id: 'email', label: 'Email (SMTP)' },
  { id: 'audit', label: 'Audit' },
] as const;
type GlobalSection = (typeof GLOBAL_SECTIONS)[number]['id'];

function useRun() {
  const toast = useToast();
  const queryClient = useQueryClient();
  return async (job: () => Promise<unknown>, done?: string) => {
    try {
      await job();
      await queryClient.invalidateQueries();
      if (done) toast.push('success', done);
      return true;
    } catch (err) {
      toast.push('danger', errorText(err));
      return false;
    }
  };
}

function General({ card }: { card: ProjectCard }) {
  const run = useRun();
  const [title, setTitle] = useState(card.title);
  const [description, setDescription] = useState(card.description);
  const [color, setColor] = useState(card.color);
  const [status, setStatus] = useState(card.status);
  return (
    <div className="org-xbox">
      <div className="org-xform">
        <Text>Title</Text>
        <TextField value={title} aria-label="Title" onChange={(e) => setTitle(e.target.value)} />
        <Text>Description</Text>
        <TextArea
          value={description}
          aria-label="Description"
          onChange={(e) => setDescription(e.target.value)}
        />
        <Text>Color</Text>
        <ColorField value={color} onChange={setColor} />
        <Text>Status</Text>
        <Select
          ariaLabel="Status"
          value={status}
          onChange={(v) => setStatus(v as ProjectCard['status'])}
          options={[
            { value: 'active', label: 'Active' },
            { value: 'archived', label: 'Archived (read-only)' },
          ]}
        />
      </div>
      <div className="org-xpage__bar">
        <Button
          variant="primary"
          disabled={!title.trim()}
          onClick={() =>
            void run(() => v04.patchProject(card.uuid, { title, description, color, status }), 'Saved')
          }
        >
          Save
        </Button>
        {card.has_cover && (
          <Button onClick={() => void run(() => v04.removeCover(card.uuid))}>Remove cover</Button>
        )}
      </div>
    </div>
  );
}

function Studios({ card }: { card: ProjectCard }) {
  const run = useRun();
  const { data: all = [] } = useQuery({ queryKey: ['studios'], queryFn: () => v04.studios() });
  const [rows, setRows] = useState(
    card.studios.map((s) => ({ studio_id: s.studio_id, share_pct: s.share_pct })),
  );
  const total = rows.reduce((n, r) => n + r.share_pct, 0);
  const free = all.filter((s) => !rows.some((r) => r.studio_id === s.id));
  return (
    <div className="org-xbox">
      {rows.map((r) => (
        <div key={r.studio_id} className="org-xpage__bar">
          <Text>{all.find((s) => s.id === r.studio_id)?.name ?? '…'}</Text>
          <NumberField
            ariaLabel="Share"
            value={r.share_pct}
            min={0}
            max={100}
            unit="%"
            onChange={(v) =>
              setRows(rows.map((x) => (x.studio_id === r.studio_id ? { ...x, share_pct: v } : x)))
            }
          />
          <Button
            size="sm"
            onClick={() => setRows(rows.filter((x) => x.studio_id !== r.studio_id))}
          >
            Remove
          </Button>
        </div>
      ))}
      {free.length > 0 && (
        <Select
          ariaLabel="Add production company"
          placeholder="Add production company…"
          value=""
          options={free.map((s) => ({ value: s.id, label: s.name }))}
          onChange={(id) => setRows([...rows, { studio_id: id, share_pct: 0 }])}
        />
      )}
      <Text variant={total > 100 ? 'accent' : 'muted'}>Total {total.toFixed(2)} %</Text>
      <Button
        variant="primary"
        disabled={total > 100.0001}
        onClick={() => void run(() => v04.putProjectStudios(card.uuid, rows), 'Saved')}
      >
        Save
      </Button>
    </div>
  );
}

function Paths({ card }: { card: ProjectCard }) {
  const run = useRun();
  const [rows, setRows] = useState(Object.entries(card.folder_paths));
  return (
    <div className="org-xbox">
      <Text variant="mono">{card.path}</Text>
      {rows.map(([k, v], i) => (
        <div key={i} className="org-xpage__bar">
          <TextField
            aria-label="Name"
            placeholder="name"
            value={k}
            onChange={(e) => setRows(rows.map((r, n) => (n === i ? [e.target.value, r[1]] : r)))}
          />
          <TextField
            aria-label="Path"
            placeholder="path"
            value={v}
            onChange={(e) => setRows(rows.map((r, n) => (n === i ? [r[0], e.target.value] : r)))}
          />
          <Button size="sm" onClick={() => setRows(rows.filter((_, n) => n !== i))}>
            Remove
          </Button>
        </div>
      ))}
      <div className="org-xpage__bar">
        <Button onClick={() => setRows([...rows, ['', '']])}>Add path</Button>
        <Button
          variant="primary"
          onClick={() =>
            void run(
              () =>
                v04.patchProject(card.uuid, {
                  folder_paths: Object.fromEntries(rows.filter(([k]) => k.trim())),
                }),
              'Saved',
            )
          }
        >
          Save
        </Button>
      </div>
    </div>
  );
}

function Appearance({ card }: { card: ProjectCard }) {
  const run = useRun();
  const [density, setDensity] = useState(String(card.appearance.cards ?? 'covers'));
  return (
    <div className="org-xbox">
      <div className="org-xform">
        <Text>Entity cards</Text>
        <Select
          ariaLabel="Entity cards"
          value={density}
          onChange={setDensity}
          options={[
            { value: 'covers', label: 'With thumbnails' },
            { value: 'compact', label: 'Compact' },
          ]}
        />
      </div>
      <Button
        variant="primary"
        onClick={() =>
          void run(() => v04.patchProject(card.uuid, { appearance: { cards: density } }), 'Saved')
        }
      >
        Save
      </Button>
    </div>
  );
}

function Audit({ project }: { project?: string }) {
  const { data = [] } = useQuery({
    queryKey: ['audit', project ?? 'all'],
    queryFn: () => v04.audit(project),
  });
  return (
    <table className="org-xmatrix">
      <thead>
        <tr>
          <th>When</th>
          <th>Action</th>
          <th>On</th>
          <th>Change</th>
        </tr>
      </thead>
      <tbody>
        {data.map((r) => (
          <tr key={r.id}>
            <td>{r.ts.slice(0, 19).replace('T', ' ')}</td>
            <td>{r.action}</td>
            <td>{r.resource_type}</td>
            <td>{JSON.stringify(r.diff).slice(0, 160)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function StudioList() {
  const run = useRun();
  const { data = [] } = useQuery({ queryKey: ['studios'], queryFn: () => v04.studios() });
  const [name, setName] = useState('');
  const [removing, setRemoving] = useState<string | null>(null);
  return (
    <div className="org-xbox">
      {data.map((s) => (
        <div key={s.id} className="org-xpage__bar">
          <ColorField value={s.color} onChange={(c) => void run(() => v04.patchStudio(s.id, s.name, c))} />
          <Text>{s.name}</Text>
          <Button size="sm" onClick={() => setRemoving(s.id)}>
            Delete
          </Button>
        </div>
      ))}
      <div className="org-xpage__bar">
        <TextField
          aria-label="New studio name"
          placeholder="New studio"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <Button
          variant="primary"
          disabled={!name.trim()}
          onClick={() =>
            void run(() => v04.createStudio(name, '--series-1')).then((ok) => ok && setName(''))
          }
        >
          Add
        </Button>
        <Button onClick={() => void run(() => v04.importStudios(), 'Imported')}>
          Import from project companies
        </Button>
      </div>
      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(o) => !o && setRemoving(null)}
        title="Delete studio"
        onConfirm={async () => {
          if (removing) await run(() => v04.deleteStudio(removing));
        }}
      >
        People keep their account, but lose this home studio.
      </ConfirmDialog>
    </div>
  );
}

function Capabilities() {
  const run = useRun();
  const isAdmin = useAuthStore((s) => s.auth?.user.role_name === 'admin');
  const { data } = useQuery({ queryKey: ['capabilities'], queryFn: () => v04.capabilities() });
  if (!data) return null;
  const roles = Object.keys(data.roles);
  return (
    <table className="org-xmatrix">
      <thead>
        <tr>
          <th>Capability</th>
          {roles.map((r) => (
            <th key={r}>{roleLabel(r)}</th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.capabilities.map((c) => (
          <tr key={c}>
            <td>{c}</td>
            {roles.map((r) => (
              <td key={r}>
                <Checkbox
                  ariaLabel={`${c} for ${roleLabel(r)}`}
                  checked={data.roles[r]?.includes(c) ?? false}
                  disabled={!isAdmin || r === 'admin' || r === 'executive_producer'}
                  onChange={(on) => void run(() => v04.putCapability(r, c, on))}
                />
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function DefaultDepartments() {
  const run = useRun();
  const { data } = useQuery({
    queryKey: ['default-departments'],
    queryFn: () => v04.defaultDepartments(),
  });
  const [text, setText] = useState<string | null>(null);
  if (!data) return null;
  const shown = text ?? data.join(', ');
  return (
    <div className="org-xbox">
      <Text>Departments copied into new projects (comma-separated)</Text>
      <TextField
        aria-label="Default departments"
        value={shown}
        onChange={(e) => setText(e.target.value)}
      />
      <Button
        variant="primary"
        onClick={() => void run(() => v04.putDefaultDepartments(shown.split(',')), 'Saved')}
      >
        Save
      </Button>
    </div>
  );
}

function CalendarPower() {
  const run = useRun();
  const { data } = useQuery({ queryKey: ['global-settings'], queryFn: () => v04.settings() });
  const [value, setValue] = useState<number | null>(null);
  if (!data) return null;
  const shown = value ?? data.power_drag_dates;
  return (
    <div className="org-xbox">
      <Text>Power needed to drag dates in calendars and Gantts</Text>
      <NumberField
        ariaLabel="Power threshold"
        mode="int"
        min={0}
        max={100}
        value={shown}
        onChange={setValue}
      />
      <Button variant="primary" onClick={() => void run(() => v04.putSettings(shown), 'Saved')}>
        Save
      </Button>
    </div>
  );
}

function Smtp() {
  const run = useRun();
  const { data } = useQuery({ queryKey: ['global-settings'], queryFn: () => v04.settings() });
  const [form, setForm] = useState<Record<string, string>>({});
  const [to, setTo] = useState('');
  useEffect(() => {
    if (!data?.smtp) return;
    const { host, port, username, sender, security } = data.smtp;
    setForm({
      host: host ?? '',
      port: String(port ?? 587),
      username: username ?? '',
      sender: sender ?? '',
      security: security ?? 'starttls',
      password: '',
    });
  }, [data]);
  if (!data) return null;
  if (!data.smtp) return <Banner severity="info">Only Admin can edit email settings.</Banner>;
  const field = (key: string, label: string, type = 'text') => (
    <>
      <Text>{label}</Text>
      <TextField
        aria-label={label}
        type={type}
        autoComplete="off"
        value={form[key] ?? ''}
        onChange={(e) => setForm({ ...form, [key]: e.target.value })}
      />
    </>
  );
  return (
    <div className="org-xbox">
      {!data.smtp_configured && (
        <Banner severity="warning">
          SMTP is not configured: invitations and password reset by email are off.
        </Banner>
      )}
      <div className="org-xform">
        {field('host', 'Server')}
        {field('port', 'Port', 'number')}
        {field('sender', 'Sender address')}
        {field('username', 'Username')}
        {field('password', data.smtp.has_password ? 'Password (unchanged if empty)' : 'Password', 'password')}
        <Text>Security</Text>
        <Select
          ariaLabel="Security"
          value={form.security ?? 'starttls'}
          onChange={(v) => setForm({ ...form, security: v })}
          options={[
            { value: 'starttls', label: 'STARTTLS' },
            { value: 'ssl', label: 'SSL/TLS' },
            { value: 'none', label: 'None (not encrypted)' },
          ]}
        />
      </div>
      <div className="org-xpage__bar">
        <Button
          variant="primary"
          onClick={() =>
            void run(
              () =>
                v04.putSmtp({ ...form, port: Number(form.port) || 587, password: form.password || null }),
              'Saved',
            )
          }
        >
          Save
        </Button>
        <TextField
          aria-label="Test address"
          placeholder="address"
          value={to}
          onChange={(e) => setTo(e.target.value)}
        />
        <Button
          disabled={!data.smtp_configured || !to.includes('@')}
          onClick={() => void run(() => v04.testSmtp(to), 'Test email sent')}
        >
          Send test email
        </Button>
      </div>
    </div>
  );
}

function ProjectSections({ card, section }: { card: ProjectCard; section: Section }) {
  const active = useProjectStore((s) => s.activeProjectUuid);
  const navigateTo = useRun();
  if (section === 'departments' && card.uuid !== active) {
    return (
      <Banner severity="info">
        Departments are edited in the active project.{' '}
        <Button size="sm" onClick={() => void navigateTo(() => activateProject(card.uuid))}>
          Make {card.title} active
        </Button>
      </Banner>
    );
  }
  switch (section) {
    case 'general':
      return <General key={card.uuid} card={card} />;
    case 'studios':
      return <Studios key={card.uuid} card={card} />;
    case 'departments':
      return <DepartmentsSettings projectUuid={card.uuid} />;
    case 'roles':
      return (
        <div className="org-xbox">
          <Text>
            Roles available in this project. The global matrix is the limit; a project can only
            narrow it, per person, in Members &amp; permissions.
          </Text>
          <Capabilities />
        </div>
      );
    case 'paths':
      return <Paths key={card.uuid} card={card} />;
    case 'members':
      return <MembersMatrix key={card.uuid} card={card} />;
    case 'appearance':
      return <Appearance key={card.uuid} card={card} />;
    case 'audit':
      return <Audit project={card.uuid} />;
  }
}

function GlobalSections({ section }: { section: GlobalSection }) {
  switch (section) {
    case 'studios':
      return <StudioList />;
    case 'departments':
      return <DefaultDepartments />;
    case 'capabilities':
      return <Capabilities />;
    case 'calendar':
      return <CalendarPower />;
    case 'email':
      return <Smtp />;
    case 'audit':
      return <Audit />;
  }
}

/** One settings screen with a scope switch: Global, or one project (Admin and EP only). */
export function ProjectSettingsPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const active = useProjectStore((s) => s.activeProjectUuid);
  const { data: cards = [] } = useProjectCards();
  const scope = params.get('scope') ?? active ?? 'global';
  const card = cards.find((c) => c.uuid === scope);
  const section = params.get('section') ?? '';
  const go = (next: string, sec?: string) =>
    setParams({ scope: next, ...(sec ? { section: sec } : {}) }, { replace: true });
  const projectSection = SECTIONS.find((s) => s.id === section)?.id ?? 'general';
  const globalSection = GLOBAL_SECTIONS.find((s) => s.id === section)?.id ?? 'studios';

  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText="Project Settings">
      <div className="org-sidenav-shell org-settings">
        <SideNav<string>
          ariaLabel="Settings scope"
          activeId={scope}
          onSelect={(id) => go(id)}
          groups={[
            { title: 'Global', items: [{ id: 'global', label: 'All projects' }] },
            {
              title: 'Active',
              items: cards
                .filter((c) => c.status === 'active')
                .map((c) => ({ id: c.uuid, label: c.title })),
            },
            {
              title: 'Archived',
              items: cards
                .filter((c) => c.status === 'archived')
                .map((c) => ({ id: c.uuid, label: c.title })),
            },
          ]}
        />
        <div className="org-xpage">
          <div className="org-xpage__bar">
            <ViewSwitcher
              ariaLabel="Section"
              items={scope === 'global' ? [...GLOBAL_SECTIONS] : SECTIONS}
              activeId={scope === 'global' ? globalSection : projectSection}
              onChange={(id) => go(scope, id)}
            />
            {card && <Badge tone="neutral">{card.title}</Badge>}
          </div>
          {scope === 'global' ? (
            <GlobalSections section={globalSection} />
          ) : card ? (
            <ProjectSections card={card} section={projectSection} />
          ) : null}
        </div>
      </div>
    </AuthenticatedShell>
  );
}
