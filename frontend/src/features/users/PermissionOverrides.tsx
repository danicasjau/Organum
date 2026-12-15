import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { SegmentedControl, Select, Text, TextField } from '../../components/ui';
import { apiClient } from '../../lib/api/client';
import { roleLabel, SUPER_ROLES, type MemberRule } from '../../lib/api/v04';
import { useRoles } from './useRoles';

/** Global capabilities (resolver.CAPABILITIES): what a person may do with a project as a whole. */
export const CAPABILITY_KEYS: readonly string[] = [
  'view',
  'comment',
  'edit',
  'project.settings',
  'project.cover',
  'user.manage',
  'folder.permissions',
  'cost.view',
  'cost.edit',
  'share.create',
  'schedule.drag',
];

/** The ones the members table shows as columns; the person panel lists every key. */
export const MATRIX_KEYS: readonly string[] = [
  'comment',
  'edit',
  'share.create',
  'cost.view',
  'cost.edit',
  'schedule.drag',
  'folder.permissions',
  'user.manage',
];

export type Overrides = Record<string, MemberRule>;

/** Set one key to Default (removed), Allow or Deny. */
export function withOverride(
  current: Overrides,
  key: string,
  choice: MemberRule | null,
): Overrides {
  const next = { ...current };
  if (choice) next[key] = choice;
  else delete next[key];
  return next;
}

const CHOICES = [
  { value: '', label: 'Default', title: 'Follow the role' },
  { value: 'allow', label: 'Allow' },
  { value: 'deny', label: 'Deny' },
];

/** Default (follow the role) / Allow / Deny for one permission of one person. */
export function OverrideChoice({
  label,
  value,
  disabled,
  compact,
  onChange,
}: {
  label: string;
  value: MemberRule | undefined;
  disabled?: boolean;
  compact?: boolean;
  onChange: (choice: MemberRule | null) => void;
}) {
  const pick = (v: string) => onChange(v === 'allow' || v === 'deny' ? v : null);
  if (compact) {
    return (
      <Select
        ariaLabel={label}
        disabled={disabled}
        value={value ?? ''}
        options={CHOICES.map(({ value: v, label: l }) => ({ value: v, label: l }))}
        onChange={pick}
      />
    );
  }
  return (
    <SegmentedControl
      size="sm"
      ariaLabel={label}
      disabled={disabled}
      value={value ?? ''}
      onChange={pick}
      options={CHOICES}
    />
  );
}

/** Role in one project; Admin and Executive Producer are global roles only. */
export function RoleOverrideSelect({
  value,
  disabled,
  onChange,
}: {
  value: string | null;
  disabled?: boolean;
  onChange: (role: string | null) => void;
}) {
  const roles = useRoles();
  return (
    <Select
      ariaLabel="Role in this project"
      disabled={disabled}
      value={value ?? ''}
      options={[
        { value: '', label: 'Global role' },
        ...roles
          .filter((r) => !SUPER_ROLES.includes(r.name))
          .map((r) => ({ value: r.name, label: r.label })),
      ]}
      onChange={(v) => onChange(v || null)}
    />
  );
}

/** Every capability and project permission of one person, each Default / Allow / Deny. */
export function OverrideList({
  project,
  overrides,
  disabled,
  onChange,
}: {
  project: string;
  overrides: Overrides;
  disabled: boolean;
  onChange: (next: Overrides) => void;
}) {
  const [filter, setFilter] = useState('');
  const { data: roles = [] } = useQuery({
    queryKey: ['admin-roles', project],
    queryFn: () => apiClient.listRoles(project),
  });
  const keys = useMemo(() => {
    const perms = Object.keys(roles[0]?.permissions ?? {}).sort();
    const q = filter.trim().toLowerCase();
    return [...CAPABILITY_KEYS, ...perms].filter((k) => !q || k.toLowerCase().includes(q));
  }, [roles, filter]);
  const changed = Object.keys(overrides).length;
  return (
    <div className="org-xform">
      <Text>Overrides</Text>
      <Text variant="muted">
        {changed === 0
          ? 'None: everything follows the role.'
          : `${changed} permission${changed === 1 ? '' : 's'} differ from the role. An override always wins.`}
      </Text>
      <Text>Find</Text>
      <TextField
        aria-label="Find a permission"
        placeholder="e.g. task, cost, share"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
      />
      {keys.map((k) => (
        <OverrideRow
          key={k}
          permission={k}
          value={overrides[k]}
          disabled={disabled}
          onChange={(choice) => onChange(withOverride(overrides, k, choice))}
        />
      ))}
    </div>
  );
}

function OverrideRow({
  permission,
  value,
  disabled,
  onChange,
}: {
  permission: string;
  value: MemberRule | undefined;
  disabled: boolean;
  onChange: (choice: MemberRule | null) => void;
}) {
  return (
    <>
      <Text variant={value ? undefined : 'muted'}>{permission}</Text>
      <OverrideChoice label={permission} value={value} disabled={disabled} onChange={onChange} />
    </>
  );
}

export { roleLabel };
