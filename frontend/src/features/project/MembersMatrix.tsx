import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Select, Text, useToast } from '../../components/ui';
import { errorText, roleLabel, v04, type MemberRow, type ProjectCard } from '../../lib/api/v04';
import {
  MATRIX_KEYS,
  OverrideChoice,
  RoleOverrideSelect,
  withOverride,
} from '../users/PermissionOverrides';
import { useRoles } from '../users/useRoles';

/** Members of one project: role here and the most used per-person overrides. */
export function MembersMatrix({ card }: { card: ProjectCard }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  useRoles(); // labels of custom roles
  const { data: members = [] } = useQuery({
    queryKey: ['members', card.uuid],
    queryFn: () => v04.members(card.uuid),
  });
  const { data: accounts = [] } = useQuery({
    queryKey: ['accounts'],
    queryFn: () => v04.accounts(),
  });
  const editable = new Set(accounts.filter((a) => a.can_edit).map((a) => a.id));
  const run = async (job: () => Promise<unknown>) => {
    try {
      await job();
    } catch (err) {
      toast.push('danger', errorText(err));
    }
    await queryClient.invalidateQueries({ queryKey: ['members'] });
    await queryClient.invalidateQueries({ queryKey: ['accounts'] });
  };
  const save = (m: MemberRow, patch: Partial<MemberRow>) =>
    run(() =>
      v04.putMember(card.uuid, m.account_id, {
        role_override: 'role_override' in patch ? (patch.role_override ?? null) : m.role_override,
        extra_permissions: patch.extra_permissions ?? m.extra_permissions,
      }),
    );
  const outside = accounts.filter((a) => a.active && !members.some((m) => m.account_id === a.id));
  return (
    <div className="org-xbox">
      <table className="org-xmatrix">
        <thead>
          <tr>
            <th>Person</th>
            <th>Global role</th>
            <th>Role here</th>
            {MATRIX_KEYS.map((c) => (
              <th key={c}>{c}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {members.map((m) => {
            const locked = !editable.has(m.account_id);
            return (
              <tr key={m.account_id}>
                <td>{m.display_name}</td>
                <td>{roleLabel(m.role)}</td>
                <td>
                  <RoleOverrideSelect
                    value={m.role_override}
                    disabled={locked}
                    onChange={(role_override) => void save(m, { role_override })}
                  />
                </td>
                {MATRIX_KEYS.map((c) => (
                  <td key={c}>
                    <OverrideChoice
                      compact
                      label={`${c} for ${m.display_name}`}
                      disabled={locked}
                      value={m.extra_permissions[c]}
                      onChange={(choice) =>
                        void save(m, {
                          extra_permissions: withOverride(m.extra_permissions, c, choice),
                        })
                      }
                    />
                  </td>
                ))}
                <td>
                  <Button
                    size="sm"
                    disabled={locked}
                    onClick={() => void run(() => v04.removeMember(card.uuid, m.account_id))}
                  >
                    Remove
                  </Button>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <Text variant="muted">
        Default follows the person&apos;s role; Allow and Deny always win over it. Every other
        permission is in the person&apos;s panel (Users).
      </Text>
      {outside.length > 0 && (
        <Select
          ariaLabel="Add member"
          placeholder="Add member…"
          value=""
          options={outside.map((a) => ({
            value: a.id,
            label: `${a.display_name} (${roleLabel(a.role)})`,
          }))}
          onChange={(id) =>
            void run(() =>
              v04.putMember(card.uuid, id, { role_override: null, extra_permissions: {} }),
            )
          }
        />
      )}
    </div>
  );
}
