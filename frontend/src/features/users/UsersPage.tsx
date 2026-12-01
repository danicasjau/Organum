import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useMemo, useRef, useState, type ChangeEvent, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Avatar,
  Badge,
  Button,
  Dialog,
  Panel,
  SearchField,
  Select,
  Stack,
  Text,
  TextField,
  useFlashToast,
} from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { apiClient, type DepartmentOut, type UserOut } from '../../lib/api/client';
import { AdminConsoleContent } from '../admin/AdminPage';
import { hasPerm, useAuthStore } from '../auth/authStore';
import { deptColorHex } from '../departments/deptColors';
import { ActivationPeriodsEditor } from '../people/ActivationPeriodsEditor';
import { CompaniesSection } from '../people/CompaniesSection';
import { DepartmentsSection } from '../people/DepartmentsSection';
import { DepartmentMultiSelect } from '../people/DepartmentMultiSelect';
import { WorkHoursEditor } from '../people/WorkHoursEditor';
import { TimeCapacitySection } from './TimeCapacitySection';
import './UsersPage.css';

/** Admin-console sections rendered through AdminConsoleContent. */
const ADMIN_SECTIONS = {
  roles: 'roles',
  default_tasks: 'default_tasks',
  dep_templates: 'dep_templates',
  rules: 'rules',
  production: 'project',
  database: 'database',
  audit: 'audit',
} as const;

function VirtualUserRow({
  user,
  selected,
  start,
  size,
  projectUuid,
  onSelect,
}: {
  user: UserOut;
  selected: boolean;
  start: number;
  size: number;
  projectUuid: string;
  onSelect: () => void;
}) {
  const rowRef = useRef<HTMLButtonElement>(null);
  useCssVarRef(rowRef, '--virt-y', `${start}px`);
  useCssVarRef(rowRef, '--virt-h', `${size}px`);

  return (
    <button
      ref={rowRef}
      type="button"
      className="org-users-vrow"
      data-selected={selected ? 'true' : undefined}
      onClick={onSelect}
    >
      <Avatar
        username={user.username}
        fullName={user.full_name}
        avatarUrl={
          user.avatar_file
            ? `${apiClient.userAvatarUrl(user.id, projectUuid)}?v=${encodeURIComponent(user.avatar_file)}`
            : null
        }
        size="sm"
      />
      <span className="org-users-vrow__main">
        <span className="org-users-vrow__name">{user.full_name}</span>
        <span className="org-users-vrow__sub">
          @{user.username} · {user.role_label}
          {user.company_name ? ` · ${user.company_name}` : ''}
        </span>
      </span>
      <Badge tone={user.is_active ? 'success' : 'danger'}>
        {user.is_active ? 'Active' : 'Inactive'}
      </Badge>
    </button>
  );
}

function VirtualBodyContainer({
  totalSize,
  children,
}: {
  totalSize: number;
  children: React.ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useCssVarRef(ref, '--virt-total-h', `${totalSize}px`);
  return (
    <div ref={ref} className="org-users-vlist__inner">
      {children}
    </div>
  );
}

/** People, companies and administration of the active project (inside Settings). */
export function UsersContent({ section: activeTab }: { section: string }) {
  const [, setSearchParams] = useSearchParams();
  const auth = useAuthStore((s) => s.auth);
  const canAdmin = hasPerm(auth?.permissions, 'role.manage');

  const projectUuid = auth?.project_uuid ?? null;
  const queryClient = useQueryClient();
  const canManageUsers = hasPerm(auth?.permissions, 'user.manage');
  const canManageDepts = hasPerm(auth?.permissions, 'entity.manage');
  const canEditActivation = canManageUsers || hasPerm(auth?.permissions, 'task.edit_schedule');

  const [query, setQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  useFlashToast(feedback, () => setFeedback(null), 'success');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  useFlashToast(errorMsg, () => setErrorMsg(null), 'danger');

  const [createUserOpen, setCreateUserOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [newRoleId, setNewRoleId] = useState('');
  const [newCompanyId, setNewCompanyId] = useState('');
  const [newCapHours, setNewCapHours] = useState('8');

  const [resetPwOpen, setResetPwOpen] = useState(false);
  const [resetPwValue, setResetPwValue] = useState('');


  const avatarInputRef = useRef<HTMLInputElement>(null);
  const listParentRef = useRef<HTMLDivElement>(null);

  const usersQuery = useQuery({
    queryKey: ['users', projectUuid],
    queryFn: () => apiClient.listUsers(projectUuid),
    enabled: Boolean(projectUuid),
  });
  const rolesQuery = useQuery({
    queryKey: ['roles', projectUuid],
    queryFn: () => apiClient.listRoles(projectUuid),
    enabled: Boolean(projectUuid),
  });
  const companiesQuery = useQuery({
    queryKey: ['companies', projectUuid],
    queryFn: () => apiClient.listCompanies(projectUuid),
    enabled: Boolean(projectUuid),
  });
  const deptsQuery = useQuery({
    queryKey: ['departments', projectUuid],
    queryFn: () => apiClient.listDepartments(projectUuid),
    enabled: Boolean(projectUuid),
  });

  const users = useMemo(() => usersQuery.data ?? [], [usersQuery.data]);
  const roles = useMemo(() => rolesQuery.data ?? [], [rolesQuery.data]);
  const companies = useMemo(() => companiesQuery.data ?? [], [companiesQuery.data]);
  const departments = useMemo(() => deptsQuery.data ?? [], [deptsQuery.data]);

  const filteredUsers = useMemo(() => {
    const q = query.trim().toLowerCase();
    return users.filter((u) => {
      if (roleFilter !== 'all' && u.role_name !== roleFilter) return false;
      if (!q) return true;
      return (
        u.username.toLowerCase().includes(q) ||
        u.full_name.toLowerCase().includes(q) ||
        u.role_label.toLowerCase().includes(q) ||
        (u.company_name ?? '').toLowerCase().includes(q)
      );
    });
  }, [users, query, roleFilter]);

  const virtualizer = useVirtualizer({
    count: filteredUsers.length,
    getScrollElement: () => listParentRef.current,
    estimateSize: () => 34,
    overscan: 8,
  });

  const selectedUser: UserOut | null = useMemo(
    () =>
      filteredUsers.find((u) => u.id === selectedUserId) ??
      users.find((u) => u.id === selectedUserId) ??
      filteredUsers[0] ??
      null,
    [filteredUsers, users, selectedUserId],
  );

  const invalidateUsers = async () => {
    await queryClient.invalidateQueries({ queryKey: ['users', projectUuid] });
  };

  const handleCreateUser = async (e: FormEvent) => {
    e.preventDefault();
    if (!projectUuid) return;
    setErrorMsg(null);
    setFeedback(null);
    const chosenRoleId =
      newRoleId || roles.find((r) => r.name === 'artist')?.id || roles[0]?.id || '';
    try {
      const created = await apiClient.createUser(
        {
          username: newUsername.trim(),
          full_name: newFullName.trim(),
          email: newEmail.trim() || null,
          password: newPassword,
          role_id: chosenRoleId,
          company_id: newCompanyId || null,
          daily_capacity_hours: Number(newCapHours) || 8,
          timezone: 'UTC',
          must_change_password: true,
        },
        projectUuid,
      );
      setCreateUserOpen(false);
      setNewUsername('');
      setNewFullName('');
      setNewEmail('');
      setNewPassword('');
      setSelectedUserId(created.id);
      await invalidateUsers();
      setFeedback(`Created user @${created.username}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create user');
    }
  };

  const handlePatchUser = async (
    user: UserOut,
    patch: Parameters<typeof apiClient.updateUser>[1],
  ) => {
    if (!projectUuid) return;
    setErrorMsg(null);
    setFeedback(null);
    try {
      await apiClient.updateUser(user.id, patch, projectUuid);
      await invalidateUsers();
      setFeedback(`Updated @${user.username}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update user');
    }
  };

  const handleSetUserDepts = async (user: UserOut, ids: string[]) => {
    if (!projectUuid || !canManageUsers) return;
    setErrorMsg(null);
    try {
      await apiClient.setUserDepartments(user.id, ids, projectUuid);
      await invalidateUsers();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update user departments');
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (!selectedUser || !projectUuid) return;
    setErrorMsg(null);
    try {
      await apiClient.resetUserPassword(
        selectedUser.id,
        { new_password: resetPwValue, must_change_password: true },
        projectUuid,
      );
      setResetPwOpen(false);
      setResetPwValue('');
      setFeedback(`Temporary password set for @${selectedUser.username}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Reset password failed');
    }
  };

  const handleUploadAvatar = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedUser || !projectUuid) return;
    setErrorMsg(null);
    try {
      await apiClient.uploadUserAvatar(selectedUser.id, file, projectUuid);
      await invalidateUsers();
      setFeedback(`Avatar updated for @${selectedUser.username}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Avatar upload failed');
    } finally {
      e.target.value = '';
    }
  };

  const handleCreateDeptNamed = async (name: string, code: string) => {
    if (!projectUuid || !name.trim()) return;
    setErrorMsg(null);
    try {
      const created = await apiClient.createDepartment(name.trim(), projectUuid, code.trim() || undefined);
      await queryClient.invalidateQueries({ queryKey: ['departments', projectUuid] });
      setFeedback(`Department ${name.trim()} created.`);
      return created;
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to create department');
    }
  };

  const [deptColorDrafts, setDeptColorDrafts] = useState<Record<string, string>>({});
  const deptColorTimers = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const queueDeptColor = (dept: DepartmentOut, hex: string) => {
    setDeptColorDrafts((prev) => ({ ...prev, [dept.id]: hex }));
    clearTimeout(deptColorTimers.current[dept.id]);
    deptColorTimers.current[dept.id] = setTimeout(() => {
      void handlePatchDept(dept, { color: hex });
    }, 300);
  };

  const handlePatchDept = async (
    dept: DepartmentOut,
    patch: { short_code?: string; color?: string; is_active?: boolean },
  ) => {
    if (!projectUuid) return;
    setErrorMsg(null);
    try {
      await apiClient.updateDepartment(dept.id, patch, projectUuid);
      await queryClient.invalidateQueries({ queryKey: ['departments', projectUuid] });
      setFeedback(`Updated department ${dept.name}.`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to update department');
    }
  };

  return (
    <>
        <div className="org-users-page" data-ui="users-page">

          {(() => {
            const sections: Array<{ id: string; label: string; content: ReactNode }> = [
              {
                id: 'people',
                label: `Users (${users.length})`,
                content: (
                  <div className="org-users-split">
                    <div className="org-users-left">
                      <div className="org-users-toolbar">
                        <SearchField
                          value={query}
                          onChange={setQuery}
                          placeholder="Filter username, name, role, company..."
                          ariaLabel="Filter users"
                        />
                        <Select
                          ariaLabel="Role filter"
                          value={roleFilter}
                          onChange={setRoleFilter}
                          options={[
                            { value: 'all', label: 'All roles' },
                            ...roles.map((r) => ({ value: r.name, label: r.label })),
                          ]}
                        />
                        {canManageUsers && (
                          <Button
                            size="sm"
                            variant="primary"
                            onClick={() => setCreateUserOpen(true)}
                          >
                            + New User
                          </Button>
                        )}
                      </div>

                      <div
                        ref={listParentRef}
                        className="org-users-vlist"
                        role="listbox"
                        aria-label="Users directory"
                      >
                        <VirtualBodyContainer totalSize={virtualizer.getTotalSize()}>
                          {virtualizer.getVirtualItems().map((vRow) => {
                            const user = filteredUsers[vRow.index];
                            if (!user || !projectUuid) return null;
                            return (
                              <VirtualUserRow
                                key={user.id}
                                user={user}
                                selected={selectedUser?.id === user.id}
                                start={vRow.start}
                                size={vRow.size}
                                projectUuid={projectUuid}
                                onSelect={() => setSelectedUserId(user.id)}
                              />
                            );
                          })}
                        </VirtualBodyContainer>
                      </div>
                    </div>

                    <div className="org-users-right">
                      {selectedUser ? (
                        <Panel
                          key={selectedUser.id}
                          title={`Profile — ${selectedUser.full_name} (@${selectedUser.username})`}
                        >
                          <Stack gap="2">
                            <div className="org-users-profile-head">
                              <Avatar
                                username={selectedUser.username}
                                fullName={selectedUser.full_name}
                                avatarUrl={
                                  selectedUser.avatar_file && projectUuid
                                    ? `${apiClient.userAvatarUrl(selectedUser.id, projectUuid)}?v=${encodeURIComponent(selectedUser.avatar_file)}`
                                    : null
                                }
                                size="md"
                              />
                              <div>
                                <strong>{selectedUser.full_name}</strong>
                                <div className="org-users-badges">
                                  <Badge tone="accent">{selectedUser.role_label}</Badge>
                                  <Badge tone={selectedUser.is_active ? 'success' : 'danger'}>
                                    {selectedUser.is_active ? 'Active' : 'Inactive'}
                                  </Badge>
                                  {selectedUser.must_change_password && (
                                    <Badge tone="warning">Must change pw</Badge>
                                  )}
                                </div>
                              </div>
                              {canManageUsers && (
                                <div className="org-users-head-btns">
                                  <input
                                    ref={avatarInputRef}
                                    type="file"
                                    accept="image/png,image/jpeg,image/webp"
                                    className="org-users-hidden"
                                    onChange={(ev) => void handleUploadAvatar(ev)}
                                  />
                                  <Button size="sm" onClick={() => avatarInputRef.current?.click()}>
                                    Avatar
                                  </Button>
                                  <Button size="sm" onClick={() => setResetPwOpen(true)}>
                                    Reset Password
                                  </Button>
                                  {selectedUser.id !== auth?.user.id && (
                                    <Button
                                      size="sm"
                                      variant={selectedUser.is_active ? 'danger' : 'success'}
                                      onClick={() =>
                                        void handlePatchUser(selectedUser, {
                                          is_active: !selectedUser.is_active,
                                        })
                                      }
                                    >
                                      {selectedUser.is_active ? 'Deactivate' : 'Activate'}
                                    </Button>
                                  )}
                                </div>
                              )}
                            </div>

                            <div className="org-users-form-grid">
                              <label className="org-users-field">
                                <Text size="sm" variant="muted">
                                  Full Name
                                </Text>
                                <TextField
                                  defaultValue={selectedUser.full_name}
                                  disabled={!canManageUsers}
                                  onBlur={(e) => {
                                    const next = e.target.value.trim();
                                    if (next && next !== selectedUser.full_name) {
                                      void handlePatchUser(selectedUser, { full_name: next });
                                    }
                                  }}
                                />
                              </label>
                              <label className="org-users-field">
                                <Text size="sm" variant="muted">
                                  Email
                                </Text>
                                <TextField
                                  defaultValue={selectedUser.email ?? ''}
                                  disabled={!canManageUsers}
                                  onBlur={(e) => {
                                    const next = e.target.value.trim() || null;
                                    if (next !== (selectedUser.email ?? null)) {
                                      void handlePatchUser(selectedUser, { email: next });
                                    }
                                  }}
                                />
                              </label>
                              <label className="org-users-field">
                                <Text size="sm" variant="muted">
                                  Role
                                </Text>
                                <Select
                                  ariaLabel="User role"
                                  disabled={
                                    !canManageUsers ||
                                    (selectedUser.role_name === 'admin' &&
                                      auth?.user.role_name !== 'admin')
                                  }
                                  value={selectedUser.role_id}
                                  options={roles
                                    .filter(
                                      (r) => r.name !== 'admin' || auth?.user.role_name === 'admin',
                                    )
                                    .map((r) => ({ value: r.id, label: r.label }))}
                                  onChange={(v) =>
                                    void handlePatchUser(selectedUser, { role_id: v })
                                  }
                                />
                              </label>
                              <label className="org-users-field">
                                <Text size="sm" variant="muted">
                                  Company
                                </Text>
                                <Select
                                  ariaLabel="User company"
                                  disabled={!canManageUsers}
                                  value={selectedUser.company_id ?? '__none__'}
                                  options={[
                                    { value: '__none__', label: 'None' },
                                    ...companies.map((c) => ({
                                      value: c.id,
                                      label: `${c.name} (${c.short_code})`,
                                    })),
                                  ]}
                                  onChange={(v) =>
                                    void handlePatchUser(selectedUser, {
                                      company_id: v === '__none__' ? null : v,
                                    })
                                  }
                                />
                              </label>
                              <div className="org-users-field">
                                <Text size="sm" variant="muted">
                                  Daily Capacity (from working hours)
                                </Text>
                                <Badge tone="neutral">
                                  {selectedUser.daily_capacity_hours}h / day
                                </Badge>
                              </div>
                              <label className="org-users-field">
                                <Text size="sm" variant="muted">
                                  Timezone
                                </Text>
                                <TextField
                                  disabled={!canManageUsers}
                                  defaultValue={selectedUser.timezone}
                                  onBlur={(e) =>
                                    void handlePatchUser(selectedUser, {
                                      timezone: e.target.value || 'UTC',
                                    })
                                  }
                                />
                              </label>
                            </div>

                            <div className="org-users-section">
                              <Text size="sm">
                                <strong>Departments</strong>
                              </Text>
                              <DepartmentMultiSelect
                                ariaLabel="User departments"
                                departments={departments}
                                selectedIds={selectedUser.department_ids ?? []}
                                disabled={!canManageUsers}
                                onChange={(ids) => void handleSetUserDepts(selectedUser, ids)}
                              />
                            </div>

                            <div className="org-users-section" data-ui="user-work-hours">
                              <Text size="sm">
                                <strong>Working Hours</strong>
                              </Text>
                              <WorkHoursEditor
                                key={selectedUser.id}
                                userId={selectedUser.id}
                                projectUuid={projectUuid}
                                editable={canManageUsers || selectedUser.id === auth?.user.id}
                              />
                            </div>

                            <div className="org-users-section">
                              <Text size="sm">
                                <strong>Activation Periods</strong>
                              </Text>
                              <ActivationPeriodsEditor
                                key={selectedUser.id}
                                targetKind="user"
                                targetId={selectedUser.id}
                                projectUuid={projectUuid}
                                editable={canEditActivation}
                              />
                            </div>

                            <div className="org-users-section">
                              <Text size="sm">
                                <strong>Projects Working On</strong>
                              </Text>
                              <div className="org-users-proj-list">
                                {(selectedUser.projects_working_on ?? []).map((p) => (
                                  <Badge key={p.project_uuid} tone="neutral">
                                    {p.project_name}
                                  </Badge>
                                ))}
                              </div>
                            </div>
                          </Stack>
                        </Panel>
                      ) : (
                        <Panel title="No user selected">
                          <Text size="sm" variant="muted">
                            Select a user from the list.
                          </Text>
                        </Panel>
                      )}
                    </div>
                  </div>
                ),
              },
              {
                id: 'companies',
                label: `Companies (${companies.length})`,
                content: (
                  <CompaniesSection
                    companies={companies}
                    departments={departments}
                    users={users}
                    projectUuid={projectUuid}
                    canManage={canManageUsers}
                    canEditActivation={canEditActivation}
                    currentUserId={auth?.user.id ?? null}
                  />
                ),
              },
              {
                id: 'dept_people',
                label: `Departments (${departments.length})`,
                content: (
                  <DepartmentsSection
                    departments={departments}
                    users={users}
                    companies={companies}
                    projectUuid={projectUuid}
                    canManage={canManageDepts}
                    canManageCompanies={canManageUsers}
                    canEditActivation={canEditActivation}
                    colorValue={(d) => deptColorDrafts[d.id] ?? deptColorHex(d.color)}
                    onColor={queueDeptColor}
                    onPatch={handlePatchDept}
                    onCreate={handleCreateDeptNamed}
                  />
                ),
              },
              {
                id: 'time',
                label: 'Time & Capacity',
                content: (
                  <TimeCapacitySection
                    users={users}
                    onOpenProjectSettings={canAdmin ? () => setSearchParams({ section: 'production' }) : undefined}
                  />
                ),
              },
            ];
            if (activeTab in ADMIN_SECTIONS) {
              return (
                <AdminConsoleContent
                  key={activeTab}
                  section={ADMIN_SECTIONS[activeTab as keyof typeof ADMIN_SECTIONS]}
                />
              );
            }
            return sections.find((sec) => sec.id === activeTab)?.content ?? null;
          })()}
        </div>

      <Dialog open={createUserOpen} onOpenChange={setCreateUserOpen} title="Create New User">
        <form onSubmit={handleCreateUser} className="org-users-modal">
          <Stack gap="2">
            <label className="org-users-field">
              <Text size="sm" variant="muted">
                Username
              </Text>
              <TextField
                value={newUsername}
                onChange={(e) => setNewUsername(e.target.value)}
                required
              />
            </label>
            <label className="org-users-field">
              <Text size="sm" variant="muted">
                Full Name
              </Text>
              <TextField
                value={newFullName}
                onChange={(e) => setNewFullName(e.target.value)}
                required
              />
            </label>
            <label className="org-users-field">
              <Text size="sm" variant="muted">
                Email
              </Text>
              <TextField value={newEmail} onChange={(e) => setNewEmail(e.target.value)} />
            </label>
            <label className="org-users-field">
              <Text size="sm" variant="muted">
                Temporary Password (min 10 chars)
              </Text>
              <TextField
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                required
              />
            </label>
            <label className="org-users-field">
              <Text size="sm" variant="muted">
                Role
              </Text>
              <Select
                ariaLabel="New user role"
                value={
                  newRoleId || roles.find((r) => r.name === 'artist')?.id || roles[0]?.id || ''
                }
                onChange={setNewRoleId}
                options={roles
                  .filter((r) => r.name !== 'admin' || auth?.user.role_name === 'admin')
                  .map((r) => ({ value: r.id, label: r.label }))}
              />
            </label>
            <label className="org-users-field">
              <Text size="sm" variant="muted">
                Company
              </Text>
              <Select
                ariaLabel="New user company"
                value={newCompanyId || '__none__'}
                onChange={(v) => setNewCompanyId(v === '__none__' ? '' : v)}
                options={[
                  { value: '__none__', label: 'None' },
                  ...companies.map((c) => ({ value: c.id, label: c.name })),
                ]}
              />
            </label>
            <label className="org-users-field">
              <Text size="sm" variant="muted">
                Daily Capacity (h)
              </Text>
              <TextField
                type="number"
                value={newCapHours}
                onChange={(e) => setNewCapHours(e.target.value)}
              />
            </label>
            <div className="org-users-modal-actions">
              <Button size="sm" onClick={() => setCreateUserOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="primary">
                Create User
              </Button>
            </div>
          </Stack>
        </form>
      </Dialog>

      <Dialog open={resetPwOpen} onOpenChange={setResetPwOpen} title="Reset User Password">
        <form onSubmit={handleResetPassword} className="org-users-modal">
          <Stack gap="2">
            <Text size="sm">
              Set a temporary password for <strong>{selectedUser?.username}</strong>. They will be
              forced to change it on next sign-in.
            </Text>
            <label className="org-users-field">
              <Text size="sm" variant="muted">
                Temporary Password (min 10 chars)
              </Text>
              <TextField
                type="password"
                value={resetPwValue}
                onChange={(e) => setResetPwValue(e.target.value)}
                required
              />
            </label>
            <div className="org-users-modal-actions">
              <Button size="sm" onClick={() => setResetPwOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" variant="primary">
                Set Temporary Password
              </Button>
            </div>
          </Stack>
        </form>
      </Dialog>
    </>
  );
}
