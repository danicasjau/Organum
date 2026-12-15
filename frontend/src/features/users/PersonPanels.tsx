import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef } from 'react';
import { Button, Panel, Select, Text, TextField, useToast } from '../../components/ui';
import { apiClient } from '../../lib/api/client';
import { errorText, v04, type AccountRow, type MemberRule } from '../../lib/api/v04';
import { hasPerm, useAuthStore } from '../auth/authStore';
import { ActivationPeriodsEditor } from '../people/ActivationPeriodsEditor';
import { DepartmentMultiSelect } from '../people/DepartmentMultiSelect';
import { WorkHoursEditor } from '../people/WorkHoursEditor';
import { OverrideList, RoleOverrideSelect } from './PermissionOverrides';
import { useActiveProject } from '../project/projectMode';

/** What one person can do in the selected project. */
export function PersonPermissions({ row }: { row: AccountRow }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const card = useActiveProject();
  const member = row.projects.find((p) => p.project_uuid === card?.uuid);
  if (!card || !card.capabilities.includes('user.manage')) return null;
  const put = async (
    role_override: string | null,
    extra_permissions: Record<string, MemberRule>,
  ) => {
    try {
      await v04.putMember(card.uuid, row.id, { role_override, extra_permissions });
    } catch (err) {
      toast.push('danger', errorText(err));
    }
    await queryClient.invalidateQueries({ queryKey: ['accounts'] });
    await queryClient.invalidateQueries({ queryKey: ['members'] });
  };
  return (
    <Panel title={`Permissions in ${card.title}`} collapsible>
      {member ? (
        <>
          <div className="org-xform">
            <Text>Role here</Text>
            <RoleOverrideSelect
              value={member.role_override}
              disabled={!row.can_edit}
              onChange={(role) => void put(role, member.extra_permissions)}
            />
          </div>
          <OverrideList
            project={card.uuid}
            overrides={member.extra_permissions}
            disabled={!row.can_edit}
            onChange={(next) => void put(member.role_override, next)}
          />
        </>
      ) : (
        <div className="org-xpage__bar">
          <Text variant="muted">Not a member of this project.</Text>
          <Button size="sm" disabled={!row.can_edit} onClick={() => void put(null, {})}>
            Add to project
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** Departments, studio, working time and capacity of one person in the selected project. */
export function PersonWork({ row }: { row: AccountRow }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const auth = useAuthStore((s) => s.auth);
  const file = useRef<HTMLInputElement>(null);
  const project = auth?.project_uuid || null;
  const enabled = Boolean(project);
  const { data: users = [] } = useQuery({
    queryKey: ['users', project],
    queryFn: () => apiClient.listUsers(project),
    enabled,
  });
  const { data: departments = [] } = useQuery({
    queryKey: ['departments', project],
    queryFn: () => apiClient.listDepartments(project),
    enabled,
  });
  const { data: studios = [] } = useQuery({
    queryKey: ['linked-studios', project],
    queryFn: () => apiClient.listStudios(project),
    enabled,
  });
  const user = users.find((u) => u.username === row.username);
  if (!user) return null;
  const canManage = hasPerm(auth?.permissions, 'user.manage');
  const run = async (job: () => Promise<unknown>) => {
    try {
      await job();
    } catch (err) {
      toast.push('danger', errorText(err));
    }
    await queryClient.invalidateQueries({ queryKey: ['users', project] });
    await queryClient.invalidateQueries({ queryKey: ['accounts'] });
  };
  return (
    <>
      <Panel title="Departments and studio" collapsible>
        <div className="org-xform">
          <Text>Departments</Text>
          <DepartmentMultiSelect
            ariaLabel="User departments"
            departments={departments}
            selectedIds={user.department_ids ?? []}
            disabled={!canManage}
            onChange={(ids) => void run(() => apiClient.setUserDepartments(user.id, ids, project))}
          />
          <Text>Studio</Text>
          <Select
            ariaLabel="User studio"
            disabled={!canManage}
            value={user.studio_id ?? ''}
            options={[
              { value: '', label: 'None' },
              ...studios.map((c) => ({ value: c.id, label: `${c.name} (${c.kind})` })),
            ]}
            onChange={(id) =>
              void run(() => apiClient.updateUser(user.id, { studio_id: id || null }, project))
            }
          />
          <Text>Photo</Text>
          <span>
            <Button size="sm" disabled={!canManage} onClick={() => file.current?.click()}>
              Upload photo…
            </Button>
            <input
              ref={file}
              className="org-xfile-input"
              type="file"
              accept="image/png,image/jpeg,image/webp"
              tabIndex={-1}
              aria-label={`Photo of ${row.display_name}`}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void run(() => apiClient.uploadUserAvatar(user.id, f, project));
              }}
            />
          </span>
        </div>
      </Panel>
      <Panel title="Time and capacity" collapsible>
        <div className="org-xform" data-ui="user-work-hours">
          <Text>Daily capacity</Text>
          <Text>{user.daily_capacity_hours}h / day (from the working hours)</Text>
          <Text>Timezone</Text>
          <TextField
            key={user.timezone}
            aria-label="Timezone"
            disabled={!canManage}
            defaultValue={user.timezone}
            onBlur={(e) => {
              const timezone = e.target.value.trim() || 'UTC';
              if (timezone !== user.timezone)
                void run(() => apiClient.updateUser(user.id, { timezone }, project));
            }}
          />
          <div className="org-xform__wide">
            <WorkHoursEditor
              userId={user.id}
              projectUuid={project}
              editable={canManage || user.id === auth?.user.id}
            />
          </div>
        </div>
      </Panel>
      <Panel title="Activation periods" collapsible defaultOpen={false}>
        <ActivationPeriodsEditor
          targetKind="user"
          targetId={user.id}
          projectUuid={project}
          editable={canManage || hasPerm(auth?.permissions, 'task.edit_schedule')}
        />
      </Panel>
    </>
  );
}
