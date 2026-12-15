import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Avatar,
  Badge,
  Button,
  ConfirmDialog,
  Icon,
  Panel,
  SegmentedControl,
  Select,
  Text,
  TextArea,
  TextField,
  UserPicker,
  type UserPickerOption,
  useToast,
  useFlashToast,
} from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { apiClient, type LinkedStudioOut, type DepartmentOut, type UserOut } from '../../lib/api/client';
import { v04 } from '../../lib/api/v04';
import { deptColorHex } from '../departments/deptColors';
import { ActivationPeriodsEditor } from './ActivationPeriodsEditor';
import { StudioLogo } from './StudioLogo';
import { DepartmentMultiSelect } from './DepartmentMultiSelect';
import { WorkHoursSummary } from './WorkHoursEditor';
import './people.css';

type Kind = 'internal' | 'external' | 'client' | 'group';
const KIND_GROUPS: ReadonlyArray<{ kind: Kind; label: string }> = [
  { kind: 'internal', label: 'Internal studios' },
  { kind: 'external', label: 'External studios' },
  { kind: 'client', label: 'Clients' },
  { kind: 'group', label: 'Groups' },
];
const KIND_OPTIONS = KIND_GROUPS.map((g) => ({ value: g.kind, label: g.kind }));

function Swatch({ color }: { color: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useCssVarRef(ref, '--co-swatch', deptColorHex(color));
  return <span ref={ref} className="org-co__swatch" aria-hidden="true" />;
}

function DeptChip({ dept }: { dept: DepartmentOut }) {
  const ref = useRef<HTMLSpanElement>(null);
  useCssVarRef(ref, '--co-swatch', deptColorHex(dept.color));
  return (
    <span ref={ref} className="org-co__chip" title={dept.name}>
      {dept.short_code || dept.name}
    </span>
  );
}

/**
 * Studios linked to this project as a master list (grouped by kind, departments nested) plus a
 * side panel with departments, members, activation periods, working hours and comments.
 * Studios are created and edited (name, kind, colour, logo) only in the global Studios menu;
 * here people link an existing one or unlink it.
 */
export function StudiosSection({
  studios,
  departments,
  users,
  projectUuid,
  canManage,
  canEditActivation,
  currentUserId,
}: {
  studios: ReadonlyArray<LinkedStudioOut>;
  departments: ReadonlyArray<DepartmentOut>;
  users: ReadonlyArray<UserOut>;
  projectUuid: string | null;
  canManage: boolean;
  canEditActivation: boolean;
  currentUserId: string | null;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [query, setQuery] = useState('');
  const [kindFilter, setKindFilter] = useState<'all' | Kind>('all');
  const [selectedId, setSelectedId] = useState<string | null>(studios[0]?.id ?? null);
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const navigate = useNavigate();
  const [linking, setLinking] = useState('');
  const { data: allStudios = [] } = useQuery({
    queryKey: ['studios'],
    queryFn: () => v04.studios(),
    enabled: canManage,
  });
  const unlinked = allStudios.filter((g) => !studios.some((c) => c.id === g.id));
  const [layout, setLayoutState] = useState<'grid' | 'list'>(() => {
    try {
      return localStorage.getItem('organum.studiosLayout') === 'list' ? 'list' : 'grid';
    } catch {
      return 'grid';
    }
  });
  const setLayout = (v: 'grid' | 'list') => {
    setLayoutState(v);
    try {
      localStorage.setItem('organum.studiosLayout', v);
    } catch {
      // ignore storage access issues
    }
  };
  const [error, setError] = useState<string | null>(null);
  useFlashToast(error, () => setError(null), 'danger');
  const [confirmUnlink, setConfirmUnlink] = useState(false);

  const deptById = useMemo(() => new Map(departments.map((d) => [d.id, d])), [departments]);
  const q = query.trim().toLowerCase();
  const filtered = studios.filter((c) => {
    if (kindFilter !== 'all' && c.kind !== kindFilter) return false;
    if (!q) return true;
    const deptNames = (c.department_ids ?? []).map((id) => deptById.get(id)?.name ?? '');
    return [c.name, c.kind, ...deptNames].some((t) => t.toLowerCase().includes(q));
  });
  const selected = studios.find((c) => c.id === selectedId) ?? filtered[0] ?? null;

  const invalidate = () => queryClient.invalidateQueries({ queryKey: ['linked-studios', projectUuid] });
  const run = async (fn: () => Promise<unknown>, ok?: string) => {
    setError(null);
    try {
      await fn();
      await invalidate();
      if (ok) toast.push('success', ok);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed');
    }
  };

  return (
    <div className="org-co" data-ui="studios-section">
      <aside className="org-co__master">
        <div className="org-co__mhead">
          <span className="org-co__mtitle">
            Studios &amp; clients <span className="org-co__mcount">{studios.length}</span>
          </span>
          <SegmentedControl<'grid' | 'list'>
            size="sm"
            ariaLabel="Studios layout"
            value={layout}
            onChange={setLayout}
            options={[
              { value: 'grid', label: <Icon name="grid" size="sm" label="Grid" />, title: 'Grid (1:1 cards)' },
              { value: 'list', label: <Icon name="list" size="sm" label="List" />, title: 'List' },
            ]}
          />
        </div>
        {canManage && (
          <div className="org-co__filters">
            <Select
              ariaLabel="Link a studio"
              placeholder="Link a studio…"
              value={linking}
              options={[
                ...unlinked.map((g) => ({ value: g.id, label: `${g.name} (${g.kind})` })),
                { value: '__new', label: 'New studio… (Studios menu)' },
              ]}
              onChange={(id) => {
                if (id === '__new') {
                  // Studios are created only in the global Studios menu.
                  navigate('/studios?new=1');
                  return;
                }
                setLinking(id);
                void run(async () => {
                  await apiClient.linkStudio(id, projectUuid);
                  setSelectedId(id);
                  setLinking('');
                }, 'Studio linked');
              }}
            />
          </div>
        )}
        <div className="org-co__filters">
          <TextField
            aria-label="Search studios"
            placeholder="Search name, kind or department…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select
            ariaLabel="Studio kind filter"
            value={kindFilter}
            onChange={(v) => setKindFilter(v as 'all' | Kind)}
            options={[{ value: 'all', label: 'All kinds' }, ...KIND_OPTIONS]}
          />
        </div>
        {layout === 'grid' ? (
          <nav className="org-co__grid" aria-label="Studios, clients and groups">
            {filtered.map((c) => {
              const depts = (c.department_ids ?? [])
                .map((id) => deptById.get(id))
                .filter((d): d is DepartmentOut => Boolean(d));
              const isSel = selected?.id === c.id;
              return (
                <button
                  key={c.id}
                  type="button"
                  className="org-co__card"
                  data-selected={isSel ? 'true' : undefined}
                  aria-current={isSel ? 'true' : undefined}
                  aria-label={c.name}
                  onClick={() => setSelectedId(c.id)}
                >
                  <StudioLogo studio={c} size="fill" />
                  <span className="org-co__card-name">{c.name}</span>
                  <span className="org-co__card-meta">
                    <span className="org-co__card-kind">{c.kind}</span>
                  </span>
                  <span className="org-co__card-depts">
                    {depts.length === 0 ? (
                      <span className="org-co__card-none">No departments</span>
                    ) : (
                      depts.map((d) => <DeptChip key={d.id} dept={d} />)
                    )}
                  </span>
                </button>
              );
            })}
            {filtered.length === 0 && (
              <Text size="sm" variant="muted">
                Nothing matches.
              </Text>
            )}
          </nav>
        ) : (
        <nav className="org-co__tree" aria-label="Studios, clients and groups">
          {KIND_GROUPS.map((g) => {
            const list = filtered.filter((c) => c.kind === g.kind);
            if (list.length === 0) return null;
            return (
              <section key={g.kind} className="org-co__group">
                <Text size="sm" variant="muted">
                  {g.label} ({list.length})
                </Text>
                <ul className="org-co__list">
                  {list.map((c) => {
                    const open = expanded[c.id] ?? false;
                    const depts = (c.department_ids ?? [])
                      .map((id) => deptById.get(id))
                      .filter((d): d is DepartmentOut => Boolean(d));
                    return (
                      <li key={c.id}>
                        <div
                          className="org-co__item"
                          data-selected={selected?.id === c.id ? 'true' : undefined}
                        >
                          <button
                            type="button"
                            className="org-co__chev"
                            aria-label={`${open ? 'Collapse' : 'Expand'} ${c.name} departments`}
                            aria-expanded={open}
                            disabled={depts.length === 0}
                            onClick={() => setExpanded((p) => ({ ...p, [c.id]: !open }))}
                          >
                            <Icon name={open ? 'chevron-down' : 'chevron-right'} size="sm" />
                          </button>
                          <button
                            type="button"
                            className="org-co__name"
                            aria-current={selected?.id === c.id ? 'true' : undefined}
                            onClick={() => setSelectedId(c.id)}
                          >
                            <StudioLogo studio={c} size="sm" />
                            <span>{c.name}</span>
                            <Badge tone="neutral">{c.kind}</Badge>
                          </button>
                        </div>
                        {open && (
                          <ul className="org-co__depts">
                            {depts.map((d) => (
                              <li key={d.id}>
                                {d.short_code} · {d.name}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
          {filtered.length === 0 && (
            <Text size="sm" variant="muted">
              Nothing matches.
            </Text>
          )}
        </nav>
        )}
      </aside>

      <section className="org-co__panel" aria-label="Studio details">
        {!selected ? (
          <Text variant="muted">Select a studio, client or group.</Text>
        ) : (
          <StudioPanel
            key={selected.id}
            studio={selected}
            departments={departments}
            users={users}
            projectUuid={projectUuid}
            canManage={canManage}
            canEditActivation={canEditActivation}
            currentUserId={currentUserId}
            run={run}
            onUnlink={() => setConfirmUnlink(true)}
          />
        )}
      </section>

      <ConfirmDialog
        open={confirmUnlink}
        onOpenChange={setConfirmUnlink}
        title={`Unlink "${selected?.name ?? ''}" from this project?`}
        onConfirm={() =>
          run(async () => {
            if (!selected) return;
            await apiClient.unlinkStudio(selected.id, projectUuid);
            setSelectedId(null);
          }, 'Unlinked')
        }
      >
        <Text>
          The studio stays in the Studios menu. This project forgets its departments, members,
          comments, client shares and activation periods here.
        </Text>
      </ConfirmDialog>
    </div>
  );
}

function StudioPanel({
  studio,
  departments,
  users,
  projectUuid,
  canManage,
  canEditActivation,
  currentUserId,
  run,
  onUnlink,
}: {
  studio: LinkedStudioOut;
  departments: ReadonlyArray<DepartmentOut>;
  users: ReadonlyArray<UserOut>;
  projectUuid: string | null;
  canManage: boolean;
  canEditActivation: boolean;
  currentUserId: string | null;
  run: (fn: () => Promise<unknown>, ok?: string) => Promise<void>;
  onUnlink: () => void;
}) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const membersKey = ['studio-members', projectUuid, studio.id];
  const commentsKey = ['studio-comments', projectUuid, studio.id];
  const members = useQuery({
    queryKey: membersKey,
    queryFn: () => apiClient.getStudioMembers(studio.id, projectUuid),
  });
  const comments = useQuery({
    queryKey: commentsKey,
    queryFn: () => apiClient.listStudioComments(studio.id, projectUuid),
  });
  const [note, setNote] = useState('');

  const userById = useMemo(() => new Map(users.map((u) => [u.id, u])), [users]);
  const options: UserPickerOption[] = users.map((u) => ({
    id: u.id,
    username: u.username,
    fullName: u.full_name,
    roleLabel: u.role_label,
    studioName: u.studio_name,
    departmentIds: u.department_ids ?? [],
    avatarUrl: u.avatar_file ? apiClient.userAvatarUrl(u.id, projectUuid) : null,
    isActive: u.is_active,
  }));
  const primary = members.data?.primary_user_ids ?? [];
  const linked = members.data?.linked_user_ids ?? [];
  const everyone = [...primary, ...linked]
    .map((id) => userById.get(id))
    .filter((u): u is UserOut => Boolean(u));

  return (
    <div className="org-co__detail" data-ui="studio-panel">
      <div className="org-co__hero">
        <StudioLogo studio={studio} size="lg" />
      </div>
      <div className="org-co__header">
        <Swatch color={studio.color} />
        <strong>{studio.name}</strong>
        <Badge tone="neutral">{studio.kind}</Badge>
        <Button size="sm" onClick={() => navigate('/studios')}>
          Edit in Studios menu
        </Button>
        {canManage && (
          <Button size="sm" variant="danger" onClick={onUnlink}>
            Unlink
          </Button>
        )}
      </div>

      <Panel title="Departments">
        <DepartmentMultiSelect
          ariaLabel="Studio departments"
          departments={departments}
          selectedIds={studio.department_ids ?? []}
          disabled={!canManage}
          onChange={(ids) =>
            void run(() => apiClient.setStudioDepartments(studio.id, ids, projectUuid))
          }
        />
      </Panel>

      <Panel title={`Members (${everyone.length})`}>
        <div className="org-co__members">
          {everyone.length === 0 && (
            <Text size="sm" variant="muted">
              Nobody yet.
            </Text>
          )}
          <ul className="org-co__people" aria-label="Members">
            {everyone.map((u) => (
              <li key={u.id}>
                <Avatar
                  username={u.username}
                  fullName={u.full_name}
                  avatarUrl={u.avatar_file ? apiClient.userAvatarUrl(u.id, projectUuid) : null}
                  size="sm"
                />
                <span>{u.full_name}</span>
                <Badge tone="neutral">{u.role_label}</Badge>
                <Badge tone={primary.includes(u.id) ? 'accent' : 'info'}>
                  {primary.includes(u.id) ? 'primary' : 'linked'}
                </Badge>
                <WorkHoursSummary userId={u.id} projectUuid={projectUuid} />
              </li>
            ))}
          </ul>
          {canManage && (
            <div className="org-co__link">
              <Text size="sm" variant="muted">
                Link people (any studio, internal or external):
              </Text>
              <UserPicker
                ariaLabel="Link people"
                users={options.filter((o) => !primary.includes(o.id))}
                selectedIds={linked}
                multi
                placeholder="Link people…"
                onChange={(ids) =>
                  void run(async () => {
                    await apiClient.putStudioMembers(studio.id, ids, projectUuid);
                    await queryClient.invalidateQueries({ queryKey: membersKey });
                  })
                }
              />
            </div>
          )}
        </div>
      </Panel>

      <Panel title="Activation periods">
        <ActivationPeriodsEditor
          targetKind="studio"
          targetId={studio.id}
          projectUuid={projectUuid}
          editable={canEditActivation}
        />
      </Panel>

      <Panel title={`Comments (${comments.data?.length ?? 0})`}>
        <form
          className="org-co__comment-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!note.trim()) return;
            void run(async () => {
              await apiClient.addStudioComment(studio.id, note.trim(), projectUuid);
              setNote('');
              await queryClient.invalidateQueries({ queryKey: commentsKey });
            });
          }}
        >
          <TextArea
            aria-label="New comment"
            placeholder="Add a dated note (contract, availability, contacts…)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
          <Button size="sm" type="submit" disabled={!note.trim()}>
            Add note
          </Button>
        </form>
        <ul className="org-co__comments" aria-label="Comments">
          {(comments.data ?? []).map((c) => (
            <li key={c.id}>
              <div className="org-co__comment-meta">
                <strong>{c.author_name ?? 'Unknown'}</strong>
                <Text size="sm" variant="muted">
                  {new Date(c.created_at).toLocaleString()}
                </Text>
                {(canManage || c.author_id === currentUserId) && (
                  <Button
                    size="sm"
                    variant="icon"
                    aria-label="Delete comment"
                    onClick={() =>
                      void run(async () => {
                        await apiClient.deleteStudioComment(studio.id, c.id, projectUuid);
                        await queryClient.invalidateQueries({ queryKey: commentsKey });
                      })
                    }
                  >
                    <Icon name="trash" size="sm" />
                  </Button>
                )}
              </div>
              <Text>{c.body}</Text>
            </li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}
