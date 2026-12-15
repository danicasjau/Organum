import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  Banner,
  Button,
  Checkbox,
  NumberField,
  Select,
  Text,
  TextArea,
  TextField,
  useToast,
} from '../../components/ui';
import { errorText, roleLabel, v04, type ProjectCard } from '../../lib/api/v04';
import { useAuthStore } from '../auth/authStore';
import { useRoles } from '../users/useRoles';
import { ColorField } from './ColorField';
import { MembersMatrix } from './MembersMatrix';
import './project.css';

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
            void run(
              () => v04.patchProject(card.uuid, { title, description, color, status }),
              'Saved',
            )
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
        </div>
      ))}
      {free.length > 0 && (
        <Select
          ariaLabel="Link a studio"
          placeholder="Link a studio…"
          value=""
          options={free.map((s) => ({ value: s.id, label: s.name }))}
          onChange={(id) => setRows([...rows, { studio_id: id, share_pct: 0 }])}
        />
      )}
      <Text variant={total > 100 ? 'accent' : 'muted'}>Total {total.toFixed(2)} %</Text>
      <Text variant="muted">
        Every studio linked to the project is listed. Unlink one in Studios in this project.
      </Text>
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

/** Admins create, rename and delete roles; built-in ones stay. Each project sets what a role
 * may do there (Role permissions); this table sets what it may do with projects as a whole. */
function Capabilities() {
  const run = useRun();
  const queryClient = useQueryClient();
  const isAdmin = useAuthStore((s) => s.auth?.user.role_name === 'admin');
  const { data } = useQuery({ queryKey: ['capabilities'], queryFn: () => v04.capabilities() });
  const all = useRoles();
  const [label, setLabel] = useState('');
  const roleJob = (job: () => Promise<unknown>, done: string) =>
    run(async () => {
      await job();
      await queryClient.invalidateQueries({ queryKey: ['roles'] });
      await queryClient.invalidateQueries({ queryKey: ['capabilities'] });
      await queryClient.invalidateQueries({ queryKey: ['admin-roles'] });
    }, done);
  if (!data) return null;
  const roles = Object.keys(data.roles);
  return (
    <>
      {isAdmin && (
        <div className="org-xbox">
          <div className="org-xpage__bar">
            <TextField
              aria-label="New role name"
              placeholder="New role (e.g. Coordinator)"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
            <Button
              variant="primary"
              disabled={!label.trim()}
              onClick={() => {
                const name = label.trim();
                setLabel('');
                void roleJob(() => v04.createRole(name), `Created ${name}`);
              }}
            >
              Add role
            </Button>
          </div>
          {all
            .filter((r) => !r.system)
            .map((r) => (
              <CustomRoleRow
                key={`${r.name}${r.label}`}
                name={r.name}
                label={r.label}
                onRename={(next) => void roleJob(() => v04.renameRole(r.name, next), 'Renamed')}
                onDelete={() => void roleJob(() => v04.deleteRole(r.name), `Deleted ${r.label}`)}
              />
            ))}
        </div>
      )}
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
    </>
  );
}

function CustomRoleRow({
  name,
  label,
  onRename,
  onDelete,
}: {
  name: string;
  label: string;
  onRename: (label: string) => void;
  onDelete: () => void;
}) {
  const [draft, setDraft] = useState(label);
  return (
    <div className="org-xpage__bar">
      <TextField
        aria-label={`Name of role ${name}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
      <Button
        size="sm"
        disabled={!draft.trim() || draft === label}
        onClick={() => onRename(draft.trim())}
      >
        Rename
      </Button>
      <Button size="sm" variant="danger" onClick={onDelete}>
        Delete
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
        {field(
          'password',
          data.smtp.has_password ? 'Password (unchanged if empty)' : 'Password',
          'password',
        )}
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
                v04.putSmtp({
                  ...form,
                  port: Number(form.port) || 587,
                  password: form.password || null,
                }),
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

export type ProjectSection = 'general' | 'project_studios' | 'paths' | 'members';
export type GlobalSection = 'capabilities' | 'email' | 'audit_all';

export function ProjectSections({ card, section }: { card: ProjectCard; section: ProjectSection }) {
  switch (section) {
    case 'general':
      return <General key={card.uuid} card={card} />;
    case 'project_studios':
      return <Studios key={card.uuid} card={card} />;
    case 'paths':
      return <Paths key={card.uuid} card={card} />;
    case 'members':
      return <MembersMatrix key={card.uuid} card={card} />;
  }
}

export function GlobalSections({ section }: { section: GlobalSection }) {
  switch (section) {
    case 'capabilities':
      return <Capabilities />;
    case 'email':
      return <Smtp />;
    case 'audit_all':
      return <Audit />;
  }
}
