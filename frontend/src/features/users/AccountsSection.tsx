import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  Panel,
  PasswordField,
  SearchField,
  Select,
  Text,
  TextField,
  useToast,
} from '../../components/ui';
import { errorText, roleLabel, SUPER_ROLES, v04, type AccountRow } from '../../lib/api/v04';
import { useAuthStore } from '../auth/authStore';
import { RoleOverrideSelect } from './PermissionOverrides';
import { useRoles } from './useRoles';
import { useProjectCards } from '../project/projectMode';
import '../project/project.css';
import { PersonPermissions, PersonWork } from './PersonPanels';

/** Roles this person may give: only an Admin gives Admin or Executive Producer. */
function useRoleOptions(): { value: string; label: string }[] {
  const roles = useRoles();
  const isAdmin = useAuthStore((s) => s.auth?.user.role_name === 'admin');
  return roles
    .filter((r) => isAdmin || !SUPER_ROLES.includes(r.name))
    .map((r) => ({ value: r.name, label: r.label }));
}

function AccountDrawer({ row, onError }: { row: AccountRow; onError: (m: string) => void }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const isSuper = useAuthStore((s) => s.auth?.is_super ?? false);
  // Deleting a person is for Admin only, and never their own account.
  const canDelete = useAuthStore(
    (s) => s.auth?.user.role_name === 'admin' && s.auth.account_id !== row.id,
  );
  const [deleting, setDeleting] = useState(false);
  const { data: studios = [] } = useQuery({ queryKey: ['studios'], queryFn: () => v04.studios() });
  const { data: cards = [] } = useProjectCards();
  const [draft, setDraft] = useState({
    display_name: row.display_name,
    email: row.email ?? '',
    role: row.role,
    studio_id: row.studio_id ?? '',
    active: row.active,
    cost_read_only: row.cost_read_only,
  });
  const [temp, setTemp] = useState<string | null>(null);
  const roleOptions = useRoleOptions();
  const ro = !row.can_edit;
  const run = async (job: () => Promise<unknown>) => {
    try {
      await job();
    } catch (err) {
      onError(errorText(err));
    }
    await queryClient.invalidateQueries({ queryKey: ['accounts'] });
    await queryClient.invalidateQueries({ queryKey: ['users'] });
  };
  const save = () => {
    const { cost_read_only, ...rest } = draft;
    return run(() =>
      v04.patchAccount(row.id, {
        ...rest,
        studio_id: draft.studio_id || null,
        ...(isSuper ? { cost_read_only } : {}),
      }),
    );
  };
  const outside = cards.filter(
    (c) =>
      c.capabilities.includes('user.manage') &&
      !row.projects.some((p) => p.project_uuid === c.uuid),
  );
  return (
    <aside className="org-person" aria-label={`User ${row.display_name}`}>
      <div className="org-person__head">
        <Avatar
          username={row.username}
          fullName={row.display_name}
          avatarUrl={row.avatar_url}
          size={40}
        />
        <strong>{row.display_name}</strong>
        <Badge tone="accent">{roleLabel(row.role)}</Badge>
        {!row.active && <Badge tone="warning">Disabled</Badge>}
      </div>
      {ro && (
        <Banner severity="info">
          Only an Admin edits Admins, Executive Producers and their own account.
        </Banner>
      )}
      <Panel title="Account" collapsible>
        <div className="org-person__body">
          <div className="org-xform">
            <Text>Name</Text>
            <TextField
              aria-label="Name"
              disabled={ro}
              value={draft.display_name}
              onChange={(e) => setDraft({ ...draft, display_name: e.target.value })}
            />
            <Text>Email</Text>
            <TextField
              aria-label="Email"
              disabled={ro}
              value={draft.email}
              onChange={(e) => setDraft({ ...draft, email: e.target.value })}
            />
            <Text>Role</Text>
            <Select
              ariaLabel="Role"
              disabled={ro}
              value={draft.role}
              options={
                roleOptions.some((o) => o.value === draft.role)
                  ? roleOptions
                  : [...roleOptions, { value: draft.role, label: roleLabel(draft.role) }]
              }
              onChange={(role) => setDraft({ ...draft, role })}
            />
            <Text>Home studio</Text>
            <Select
              ariaLabel="Home studio"
              disabled={ro}
              value={draft.studio_id}
              options={[
                { value: '', label: 'None' },
                ...studios.map((s) => ({ value: s.id, label: s.name })),
              ]}
              onChange={(studio_id) => setDraft({ ...draft, studio_id })}
            />
            <Text>Active tasks</Text>
            <Text>{row.active_tasks}</Text>
            <Text>Studios</Text>
            <Text>{row.studios.join(', ') || '—'}</Text>
          </div>
          <Checkbox
            label="Account active"
            disabled={ro}
            checked={draft.active}
            onChange={(active) => setDraft({ ...draft, active })}
          />
          {isSuper && (
            <Checkbox
              label="Cost Control is read-only"
              disabled={ro}
              checked={draft.cost_read_only}
              onChange={(cost_read_only) => setDraft({ ...draft, cost_read_only })}
            />
          )}
          <div className="org-xpage__bar">
            <Button variant="primary" disabled={ro} onClick={() => void save()}>
              Save
            </Button>
            <Button
              disabled={ro}
              onClick={() =>
                void run(async () => setTemp((await v04.resetAccount(row.id)).temporary_password))
              }
            >
              Reset password
            </Button>
            {row.email && (
              <Button
                disabled={ro}
                title={`Email ${row.email} a link to choose a password`}
                onClick={() =>
                  void run(async () => {
                    await v04.sendWelcome(row.id);
                    toast.push('success', `Welcome email sent to ${row.email}`);
                  })
                }
              >
                Send welcome email
              </Button>
            )}
            {canDelete && (
              <Button variant="danger" onClick={() => setDeleting(true)}>
                Delete user…
              </Button>
            )}
          </div>
          <ConfirmDialog
            open={deleting}
            onOpenChange={setDeleting}
            title="Delete user"
            confirmLabel="Delete user"
            onConfirm={async () => {
              await run(async () => {
                await v04.deleteAccount(row.id);
                toast.push('success', `Deleted ${row.username}`);
              });
            }}
          >
            <Text>
              Delete <strong>{row.display_name}</strong> ({row.username})? They can no longer sign
              in and leave every project. Their work (tasks, versions, comments) keeps their name.
              This cannot be undone; to keep the account, untick Account active instead.
            </Text>
          </ConfirmDialog>
        </div>
      </Panel>
      <PersonPermissions row={row} />
      <PersonWork row={row} />
      <Panel title="Projects" collapsible>
        <div className="org-person__body">
          {row.projects.map((p) => (
            <div key={p.project_uuid} className="org-xpage__bar">
              <Text>{p.title}</Text>
              <RoleOverrideSelect
                value={p.role_override}
                disabled={ro}
                onChange={(role_override) =>
                  void run(() =>
                    v04.putMember(p.project_uuid, row.id, {
                      role_override,
                      extra_permissions: p.extra_permissions,
                    }),
                  )
                }
              />
              <Button
                size="sm"
                disabled={ro}
                onClick={() => void run(() => v04.removeMember(p.project_uuid, row.id))}
              >
                Remove
              </Button>
            </div>
          ))}
          {!ro && outside.length > 0 && (
            <Select
              ariaLabel="Add to project"
              placeholder="Add to project…"
              value=""
              options={outside.map((c) => ({ value: c.uuid, label: c.title }))}
              onChange={(p) =>
                void run(() =>
                  v04.putMember(p, row.id, { role_override: null, extra_permissions: {} }),
                )
              }
            />
          )}
        </div>
      </Panel>
      <Dialog
        open={temp !== null}
        onOpenChange={(o) => !o && setTemp(null)}
        title="Temporary password"
      >
        <Text>It is shown only once and must be changed at the next sign-in:</Text>
        <Text variant="mono">{temp}</Text>
      </Dialog>
    </aside>
  );
}

function CreateAccount({ onDone }: { onDone: (error?: string) => void }) {
  const { data: cards = [] } = useProjectCards();
  const { data: studios = [] } = useQuery({ queryKey: ['studios'], queryFn: () => v04.studios() });
  const mine = cards.filter((c) => c.capabilities.includes('user.manage'));
  const [f, setF] = useState({
    username: '',
    display_name: '',
    email: '',
    password: '',
    role: 'artist',
    studio_id: '',
  });
  const [projects, setProjects] = useState<string[]>([]);
  const roleOptions = useRoleOptions();
  const submit = async () => {
    try {
      await v04.createAccount({ ...f, studio_id: f.studio_id || null, project_uuids: projects });
      onDone();
    } catch (err) {
      onDone(errorText(err));
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onDone()}
      title="New user"
      footer={
        <Button
          variant="primary"
          disabled={!f.username || f.password.length < 10}
          onClick={() => void submit()}
        >
          Create
        </Button>
      }
    >
      <div className="org-xform">
        {(['username', 'display_name', 'email'] as const).map((k) => (
          <FormText
            key={k}
            label={k.replace('_', ' ')}
            value={f[k]}
            set={(v) => setF({ ...f, [k]: v })}
          />
        ))}
        <Text>Temporary password</Text>
        <PasswordField
          aria-label="Temporary password"
          autoComplete="new-password"
          value={f.password}
          onChange={(e) => setF({ ...f, password: e.target.value })}
        />
        <Text>Role</Text>
        <Select
          ariaLabel="Role"
          value={f.role}
          options={roleOptions}
          onChange={(role) => setF({ ...f, role })}
        />
        <Text>Home studio</Text>
        <Select
          ariaLabel="Home studio"
          value={f.studio_id}
          options={[
            { value: '', label: 'None' },
            ...studios.map((s) => ({ value: s.id, label: s.name })),
          ]}
          onChange={(studio_id) => setF({ ...f, studio_id })}
        />
        <Text>Projects</Text>
        <div className="org-xpage__bar">
          {mine.map((c) => (
            <Checkbox
              key={c.uuid}
              label={c.title}
              checked={projects.includes(c.uuid)}
              onChange={(on) =>
                setProjects(on ? [...projects, c.uuid] : projects.filter((p) => p !== c.uuid))
              }
            />
          ))}
        </div>
      </div>
    </Dialog>
  );
}

function FormText({
  label,
  value,
  set,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
}) {
  return (
    <>
      <Text>{label}</Text>
      <TextField aria-label={label} value={value} onChange={(e) => set(e.target.value)} />
    </>
  );
}

/** One row per person; account, permissions, departments and time of the selected one on the right. */
export function AccountsSection() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const canManage = useAuthStore((s) => s.auth?.capabilities?.includes('user.manage') ?? false);
  const { data = [], error } = useQuery({ queryKey: ['accounts'], queryFn: () => v04.accounts() });
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const text = query.trim().toLowerCase();
  const rows = data.filter((a) =>
    `${a.display_name} ${a.username} ${roleLabel(a.role)} ${a.studio_name ?? ''}`
      .toLowerCase()
      .includes(text),
  );
  const row = data.find((a) => a.id === selected);
  return (
    <div className="org-xpage">
      <div className="org-xpage__bar">
        <SearchField value={query} onChange={setQuery} placeholder="Find people" />
        <span className="org-xpage__grow" />
        {canManage && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            New user
          </Button>
        )}
      </div>
      {error && <Banner severity="danger">{errorText(error)}</Banner>}
      <div className="org-xpage__columns org-person__columns">
        <div className="org-xlist">
          {rows.map((a) => (
            <button
              key={a.id}
              type="button"
              className="org-xlist__row"
              data-selected={a.id === selected ? 'true' : undefined}
              onClick={() => setSelected(a.id)}
            >
              <Avatar
                username={a.username}
                fullName={a.display_name}
                avatarUrl={a.avatar_url}
                size={24}
              />
              <strong>{a.display_name}</strong>
              <Badge tone="neutral">{roleLabel(a.role)}</Badge>
              {a.studio_name && <Text variant="muted">{a.studio_name}</Text>}
              {!a.active && <Badge tone="warning">Disabled</Badge>}
              <span className="org-xpage__grow" />
              <Text variant="muted">{a.active_tasks} active tasks</Text>
              <Text variant="muted">{a.projects.map((p) => p.title).join(', ')}</Text>
            </button>
          ))}
        </div>
        {row && (
          <AccountDrawer
            key={`${row.id}${row.role}`}
            row={row}
            onError={(m) => toast.push('danger', m)}
          />
        )}
      </div>
      {creating && (
        <CreateAccount
          onDone={(err) => {
            if (err) {
              toast.push('danger', err);
              return;
            }
            setCreating(false);
            void queryClient.invalidateQueries({ queryKey: ['accounts'] });
          }}
        />
      )}
    </div>
  );
}
