import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Checkbox, Select, Text, useToast } from '../../components/ui';
import { errorText, ROLE_LABELS, roleLabel, v04, type MemberRow, type ProjectCard } from '../../lib/api/v04';
import { useAuthStore } from '../auth/authStore';

/** Permissions that can be switched off per person in one project. */
export const CAPS = ['comment', 'edit', 'share.create', 'cost.view', 'cost.edit', 'schedule.drag', 'folder.permissions', 'user.manage'];
const OVERRIDES = Object.keys(ROLE_LABELS).filter((r) => r !== 'admin' && r !== 'executive_producer');

export function RoleOverrideSelect({
  value,
  disabled,
  onChange,
}: {
  value: string | null;
  disabled?: boolean;
  onChange: (role: string | null) => void;
}) {
  return (
    <Select
      ariaLabel="Role in this project"
      disabled={disabled}
      value={value ?? ''}
      options={[
        { value: '', label: 'Global role' },
        ...OVERRIDES.map((r) => ({ value: r, label: roleLabel(r) })),
      ]}
      onChange={(v) => onChange(v || null)}
    />
  );
}

export function MembersMatrix({ card }: { card: ProjectCard }) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const power = useAuthStore((s) => s.auth?.power ?? 0);
  const { data: members = [] } = useQuery({
    queryKey: ['members', card.uuid],
    queryFn: () => v04.members(card.uuid),
  });
  const { data: accounts = [] } = useQuery({ queryKey: ['accounts'], queryFn: () => v04.accounts() });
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
            {CAPS.map((c) => (
              <th key={c}>{c}</th>
            ))}
            <th />
          </tr>
        </thead>
        <tbody>
          {members.map((m) => {
            const locked = power <= m.power;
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
                {CAPS.map((c) => (
                  <td key={c}>
                    <Checkbox
                      ariaLabel={`${c} for ${m.display_name}`}
                      disabled={locked}
                      checked={m.extra_permissions[c] !== 'deny'}
                      onChange={(on) => {
                        const next = { ...m.extra_permissions };
                        if (on) delete next[c];
                        else next[c] = 'deny';
                        void save(m, { extra_permissions: next });
                      }}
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
        Unticking removes a permission here. Ticking never gives more than the person&apos;s role.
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
