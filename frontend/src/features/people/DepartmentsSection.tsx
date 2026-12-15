import { useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import {
  Avatar,
  Badge,
  Button,
  Checkbox,
  ColorPicker,
  Dialog,
  Icon,
  Panel,
  SegmentedControl,
  Text,
  TextField,
  useToast,
} from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import {
  apiClient,
  type LinkedStudioOut,
  type DepartmentOut,
  type UserOut,
} from '../../lib/api/client';
import { deptColorHex } from '../departments/deptColors';
import { ActivationPeriodsEditor } from './ActivationPeriodsEditor';
import { StudioLogo } from './StudioLogo';
import './people.css';

type DeptPatch = { short_code?: string; color?: string; is_active?: boolean };

function ColorBar({ color }: { color: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useCssVarRef(ref, '--co-swatch', deptColorHex(color));
  return <span ref={ref} className="org-dp__bar" aria-hidden="true" />;
}

function useToggleStudioDept(projectUuid: string | null) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return async (c: LinkedStudioOut, deptId: string) => {
    const has = (c.department_ids ?? []).includes(deptId);
    const ids = has
      ? (c.department_ids ?? []).filter((x) => x !== deptId)
      : [...(c.department_ids ?? []), deptId];
    try {
      await apiClient.setStudioDepartments(c.id, ids, projectUuid);
      await queryClient.invalidateQueries({ queryKey: ['linked-studios', projectUuid] });
      toast.push('success', `${c.name}: ${has ? 'unlinked from' : 'linked to'} department`);
    } catch (err) {
      toast.push('danger', err instanceof Error ? err.message : 'Update failed');
    }
  };
}

/** People, studios and activation periods of one department. */
export function DepartmentDetail({
  department,
  users,
  studios,
  projectUuid,
  canManageStudios,
  canEditActivation,
}: {
  department: DepartmentOut;
  users: ReadonlyArray<UserOut>;
  studios: ReadonlyArray<LinkedStudioOut>;
  projectUuid: string | null;
  canManageStudios: boolean;
  canEditActivation: boolean;
}) {
  const toggleStudioDept = useToggleStudioDept(projectUuid);
  const people = users.filter((u) => (u.department_ids ?? []).includes(department.id));
  const linkedStudios = studios.filter((c) => (c.department_ids ?? []).includes(department.id));
  const byStudio = new Map<string, UserOut[]>();
  for (const u of people) {
    const k = u.studio_name ?? 'No studio';
    byStudio.set(k, [...(byStudio.get(k) ?? []), u]);
  }
  return (
    <>
      <Panel title={`People (${people.length})`}>
        {people.length === 0 ? (
          <Text size="sm" variant="muted">
            Nobody in this department yet.
          </Text>
        ) : (
          <div className="org-dp__people">
            {[...byStudio.entries()].map(([co, list]) => (
              <div key={co} className="org-dp__pgroup">
                <Text size="sm" variant="muted">
                  {co} ({list.length})
                </Text>
                <ul className="org-co__people" aria-label={`People of ${co}`}>
                  {list.map((u) => (
                    <li key={u.id}>
                      <Avatar
                        username={u.username}
                        fullName={u.full_name}
                        avatarUrl={
                          u.avatar_file ? apiClient.userAvatarUrl(u.id, projectUuid) : null
                        }
                        size="sm"
                      />
                      <span>{u.full_name}</span>
                      <Badge tone="neutral">{u.role_label}</Badge>
                      {!u.is_active && <Badge tone="danger">inactive</Badge>}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel title={`Studios (${linkedStudios.length})`}>
        <div className="org-dp__studios">
          {studios.map((c) => {
            const linked = linkedStudios.some((x) => x.id === c.id);
            return (
              <button
                key={c.id}
                type="button"
                className="org-dp__co"
                data-linked={linked ? 'true' : undefined}
                aria-pressed={linked}
                disabled={!canManageStudios}
                title={
                  canManageStudios
                    ? `${linked ? 'Unlink' : 'Link'} ${c.name}`
                    : c.name
                }
                onClick={() => void toggleStudioDept(c, department.id)}
              >
                <StudioLogo studio={c} size="sm" />
                <span>{c.name}</span>
                {linked && <Icon name="check" size="sm" />}
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel title="Activation periods">
        <ActivationPeriodsEditor
          targetKind="department"
          targetId={department.id}
          projectUuid={projectUuid}
          editable={canEditActivation}
        />
      </Panel>
    </>
  );
}

/**
 * Departments workspace, same layout as Users and Studios: the list on the
 * left, the selected department's settings, people and linked studios on the
 * right. The "Matrix" view shows every department against every studio
 * (people per intersection; click to link or unlink a studio).
 */
export function DepartmentsSection({
  departments,
  users,
  studios,
  projectUuid,
  canManage,
  canManageStudios,
  canEditActivation,
  colorValue,
  onColor,
  onPatch,
  onCreate,
  viewSwitch,
}: {
  departments: ReadonlyArray<DepartmentOut>;
  users: ReadonlyArray<UserOut>;
  studios: ReadonlyArray<LinkedStudioOut>;
  projectUuid: string | null;
  canManage: boolean;
  canManageStudios: boolean;
  canEditActivation: boolean;
  colorValue: (d: DepartmentOut) => string;
  onColor: (d: DepartmentOut, hex: string) => void;
  onPatch: (d: DepartmentOut, patch: DeptPatch) => Promise<void>;
  onCreate: (name: string, code: string) => Promise<DepartmentOut | void>;
  /** Replaces the list / matrix switch; the matrix is then the only view here. */
  viewSwitch?: ReactNode;
}) {
  const [view, setView] = useState<'list' | 'matrix'>('list');
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(departments[0]?.id ?? null);
  const [createOpen, setCreateOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newCode, setNewCode] = useState('');

  const q = query.trim().toLowerCase();
  const filtered = departments.filter(
    (d) => !q || d.name.toLowerCase().includes(q) || d.short_code.toLowerCase().includes(q),
  );
  const selected = departments.find((d) => d.id === selectedId) ?? filtered[0] ?? null;

  const peopleByDept = useMemo(() => {
    const m = new Map<string, UserOut[]>();
    for (const u of users) {
      for (const id of u.department_ids ?? []) {
        const list = m.get(id) ?? [];
        list.push(u);
        m.set(id, list);
      }
    }
    return m;
  }, [users]);
  const studiosByDept = useMemo(() => {
    const m = new Map<string, LinkedStudioOut[]>();
    for (const c of studios) {
      for (const id of c.department_ids ?? []) {
        const list = m.get(id) ?? [];
        list.push(c);
        m.set(id, list);
      }
    }
    return m;
  }, [studios]);

  const toggleStudioDept = useToggleStudioDept(projectUuid);

  const create = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!newName.trim()) return;
    const created = await onCreate(newName.trim(), newCode.trim());
    setCreateOpen(false);
    setNewName('');
    setNewCode('');
    if (created && 'id' in created) setSelectedId(created.id);
  };

  const header = (
    <div className="org-co__mhead">
      <span className="org-co__mtitle">
        Departments <span className="org-co__mcount">{departments.length}</span>
      </span>
      {viewSwitch ?? (
        <SegmentedControl<'list' | 'matrix'>
          size="sm"
          ariaLabel="Departments view"
          value={view}
          onChange={setView}
          options={[
            { value: 'list', label: 'List', title: 'List and settings' },
            { value: 'matrix', label: 'Matrix', title: 'Departments × studios' },
          ]}
        />
      )}
      {canManage && (
        <Button size="sm" variant="primary" onClick={() => setCreateOpen(true)}>
          <Icon name="plus" size="sm" /> Add
        </Button>
      )}
    </div>
  );

  const createDialog = (
    <Dialog
      open={createOpen}
      onOpenChange={setCreateOpen}
      title="New department"
      footer={
        <>
          <Button size="sm" onClick={() => setCreateOpen(false)}>
            Cancel
          </Button>
          <Button
            size="sm"
            variant="primary"
            disabled={!newName.trim()}
            onClick={() => void create()}
          >
            Create
          </Button>
        </>
      }
    >
      <form className="org-co-create" onSubmit={(e) => void create(e)}>
        <label className="org-co-create__field">
          <Text size="sm" variant="muted">
            Name
          </Text>
          <TextField
            aria-label="New department name"
            autoFocus
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
          />
        </label>
        <label className="org-co-create__field">
          <Text size="sm" variant="muted">
            Short code (optional)
          </Text>
          <TextField
            aria-label="New department code"
            value={newCode}
            onChange={(e) => setNewCode(e.target.value.toUpperCase())}
          />
        </label>
        <button type="submit" hidden aria-hidden="true" tabIndex={-1} />
      </form>
    </Dialog>
  );

  if (viewSwitch !== undefined || view === 'matrix') {
    return (
      <div className="org-dp org-dp--matrix" data-ui="departments-section">
        <section className="org-co__master org-dp__matrix-wrap">
          {header}
          <div className="org-dp__matrix-scroll">
            <table className="org-dp__matrix" aria-label="Departments by studio">
              <thead>
                <tr>
                  <th scope="col">Department</th>
                  {studios.map((c) => (
                    <th key={c.id} scope="col" title={c.name}>
                      <span className="org-dp__mcol">
                        <StudioLogo studio={c} size="sm" />
                        <span>{c.name}</span>
                      </span>
                    </th>
                  ))}
                  <th scope="col">People</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((d) => {
                  const people = peopleByDept.get(d.id) ?? [];
                  return (
                    <tr key={d.id}>
                      <th scope="row">
                        <button
                          type="button"
                          className="org-dp__mrow"
                          onClick={() => {
                            setSelectedId(d.id);
                            setView('list');
                          }}
                        >
                          <ColorBar color={d.color} />
                          <span>{d.name}</span>
                        </button>
                      </th>
                      {studios.map((c) => {
                        const linked = (c.department_ids ?? []).includes(d.id);
                        const n = people.filter((u) => u.studio_id === c.id).length;
                        return (
                          <td key={c.id}>
                            <button
                              type="button"
                              className="org-dp__cell"
                              data-linked={linked ? 'true' : undefined}
                              disabled={!canManageStudios}
                              aria-pressed={linked}
                              aria-label={`${c.name} × ${d.name}: ${linked ? 'linked' : 'not linked'}, ${n} people`}
                              title={
                                canManageStudios
                                  ? `${linked ? 'Unlink' : 'Link'} ${c.name} ${linked ? 'from' : 'to'} ${d.name}`
                                  : undefined
                              }
                              onClick={() => void toggleStudioDept(c, d.id)}
                            >
                              {linked ? <Icon name="check" size="sm" /> : null}
                              {n > 0 && <span className="org-dp__cell-n">{n}</span>}
                            </button>
                          </td>
                        );
                      })}
                      <td className="org-dp__mtotal">{people.length}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Text size="sm" variant="muted">
            ✓ = the studio covers the department · number = people of that studio in it.
          </Text>
        </section>
        {createDialog}
      </div>
    );
  }

  return (
    <div className="org-co org-dp" data-ui="departments-section">
      <aside className="org-co__master">
        {header}
        <TextField
          aria-label="Search departments"
          placeholder="Search name or code…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <nav className="org-dp__list" aria-label="Departments">
          {filtered.map((d) => {
            const isSel = selected?.id === d.id;
            return (
              <button
                key={d.id}
                type="button"
                className="org-dp__row"
                data-selected={isSel ? 'true' : undefined}
                data-inactive={d.is_active ? undefined : 'true'}
                aria-current={isSel ? 'true' : undefined}
                onClick={() => setSelectedId(d.id)}
              >
                <ColorBar color={d.color} />
                <span className="org-dp__name">{d.name}</span>
                <span className="org-dp__code">{d.short_code}</span>
                <span className="org-dp__stat" title="People">
                  <Icon name="users" size="sm" /> {peopleByDept.get(d.id)?.length ?? 0}
                </span>
                <span className="org-dp__stat" title="Studios">
                  <Icon name="building" size="sm" /> {studiosByDept.get(d.id)?.length ?? 0}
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
      </aside>

      <section className="org-co__panel" aria-label="Department settings">
        {!selected ? (
          <Text variant="muted">Select a department.</Text>
        ) : (
          <div className="org-co__detail" key={selected.id}>
            <div className="org-dp__hero">
              <ColorBar color={selected.color} />
              <strong className="org-dp__title">{selected.name}</strong>
              {!selected.is_active && <Badge tone="danger">disabled</Badge>}
            </div>
            <Panel title="Settings">
              <div className="org-dp__settings">
                <label className="org-co-create__field">
                  <Text size="sm" variant="muted">
                    Short code
                  </Text>
                  <TextField
                    aria-label={`${selected.name} short code`}
                    disabled={!canManage}
                    defaultValue={selected.short_code}
                    onBlur={(e) => {
                      const next = e.target.value.trim().toUpperCase();
                      if (next && next !== selected.short_code) {
                        void onPatch(selected, { short_code: next });
                      }
                    }}
                  />
                </label>
                <div className="org-co-create__field">
                  <Text size="sm" variant="muted">
                    Colour
                  </Text>
                  <ColorPicker
                    ariaLabel={`${selected.name} color`}
                    disabled={!canManage}
                    value={colorValue(selected)}
                    onChange={(hex) => onColor(selected, hex)}
                  />
                </div>
                <div className="org-co-create__field">
                  <Text size="sm" variant="muted">
                    Status
                  </Text>
                  <Checkbox
                    label={selected.is_active ? 'Active' : 'Disabled'}
                    disabled={!canManage}
                    checked={selected.is_active}
                    onChange={(v) => void onPatch(selected, { is_active: v })}
                  />
                </div>
              </div>
            </Panel>

            <DepartmentDetail
              department={selected}
              users={users}
              studios={studios}
              projectUuid={projectUuid}
              canManageStudios={canManageStudios}
              canEditActivation={canEditActivation}
            />
          </div>
        )}
      </section>
      {createDialog}
    </div>
  );
}
