import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { SegmentedControl, useFlashToast } from '../../components/ui';
import { apiClient, type DepartmentOut } from '../../lib/api/client';
import { AdminConsoleContent } from '../admin/AdminPage';
import { hasPerm, useAuthStore } from '../auth/authStore';
import { deptColorHex } from '../departments/deptColors';
import { CompaniesSection } from '../people/CompaniesSection';
import { DepartmentDetail, DepartmentsSection } from '../people/DepartmentsSection';
import { DepartmentsSettings } from '../settings/DepartmentsSettings';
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

/** Companies, departments, team time and administration of the active project (inside Settings). */
export function UsersContent({ section: activeTab }: { section: string }) {
  const [, setSearchParams] = useSearchParams();
  const auth = useAuthStore((s) => s.auth);
  const canAdmin = hasPerm(auth?.permissions, 'role.manage');

  const projectUuid = auth?.project_uuid ?? null;
  const queryClient = useQueryClient();
  const canManageUsers = hasPerm(auth?.permissions, 'user.manage');
  const canManageDepts = hasPerm(auth?.permissions, 'entity.manage');
  const canEditActivation = canManageUsers || hasPerm(auth?.permissions, 'task.edit_schedule');

  const [deptView, setDeptView] = useState<'list' | 'matrix'>('list');
  const [feedback, setFeedback] = useState<string | null>(null);
  useFlashToast(feedback, () => setFeedback(null), 'success');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  useFlashToast(errorMsg, () => setErrorMsg(null), 'danger');

  const usersQuery = useQuery({
    queryKey: ['users', projectUuid],
    queryFn: () => apiClient.listUsers(projectUuid),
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
  const companies = useMemo(() => companiesQuery.data ?? [], [companiesQuery.data]);
  const departments = useMemo(() => deptsQuery.data ?? [], [deptsQuery.data]);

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

  const deptSwitch = (
    <SegmentedControl<'list' | 'matrix'>
      size="sm"
      ariaLabel="Departments view"
      value={deptView}
      onChange={setDeptView}
      options={[
        { value: 'list', label: 'List' },
        { value: 'matrix', label: 'Matrix', title: 'Departments × companies' },
      ]}
    />
  );

  return (
    <>
        <div className="org-users-page" data-ui="users-page">

          {(() => {
            const sections: Array<{ id: string; content: ReactNode }> = [
              {
                id: 'companies',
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
                id: 'departments',
                content: canManageDepts && projectUuid && deptView === 'list' ? (
                  <DepartmentsSettings
                    projectUuid={projectUuid}
                    toolbarExtra={deptSwitch}
                    renderDetail={(d) => (
                      <DepartmentDetail
                        department={d}
                        users={users}
                        companies={companies}
                        projectUuid={projectUuid}
                        canManageCompanies={canManageUsers}
                        canEditActivation={canEditActivation}
                      />
                    )}
                  />
                ) : (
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
                    viewSwitch={canManageDepts ? deptSwitch : undefined}
                  />
                ),
              },
              {
                id: 'time',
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

    </>
  );
}
