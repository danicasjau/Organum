/** One list for everything that used to live in Settings, Project Settings and Users. */
export interface SettingsViewer {
  isSuper: boolean;
  isAdmin: boolean;
  isClient: boolean;
  capabilities: ReadonlyArray<string>;
  permissions: Readonly<Record<string, string>>;
}

export interface SettingsSection {
  id: string;
  label: string;
  group: 'People' | 'Projects' | 'General' | 'Project';
  visible: (v: SettingsViewer) => boolean;
}

const perm = (key: string) => (v: SettingsViewer) => (v.permissions[key] ?? 'none') !== 'none';
const cap = (key: string) => (v: SettingsViewer) => v.isSuper || v.capabilities.includes(key);
const all = () => true;
const boss = (v: SettingsViewer) => v.isSuper;

export const SETTINGS_SECTIONS: ReadonlyArray<SettingsSection> = [
  { id: 'accounts', label: 'Users', group: 'People', visible: perm('user.view') },

  { id: 'all_projects', label: 'All projects', group: 'Projects', visible: all },
  { id: 'studios', label: 'Companies (studios)', group: 'Projects', visible: boss },
  { id: 'default_departments', label: 'Default departments', group: 'Projects', visible: boss },

  { id: 'capabilities', label: 'Role limits', group: 'General', visible: boss },
  { id: 'calendar', label: 'Calendars & Gantts', group: 'General', visible: boss },
  { id: 'email', label: 'Email (SMTP)', group: 'General', visible: boss },
  { id: 'applications', label: 'Applications', group: 'General', visible: all },
  { id: 'detection', label: 'Detection', group: 'General', visible: all },
  { id: 'appearance', label: 'Appearance', group: 'General', visible: all },
  { id: 'audit_all', label: 'Audit', group: 'General', visible: boss },

  { id: 'general', label: 'General', group: 'Project', visible: boss },
  { id: 'people', label: 'People', group: 'Project', visible: perm('user.view') },
  { id: 'members', label: 'Members & permissions', group: 'Project', visible: cap('user.manage') },
  { id: 'roles', label: 'Roles', group: 'Project', visible: perm('role.manage') },
  { id: 'project_studios', label: 'Studios', group: 'Project', visible: boss },
  { id: 'companies', label: 'Companies', group: 'Project', visible: perm('user.view') },
  { id: 'departments', label: 'Departments', group: 'Project', visible: perm('entity.manage') },
  { id: 'dept_people', label: 'Department people', group: 'Project', visible: perm('user.view') },
  { id: 'default_tasks', label: 'Default tasks', group: 'Project', visible: perm('entity.manage') },
  { id: 'dep_templates', label: 'Dependency templates', group: 'Project', visible: perm('entity.manage') },
  { id: 'rules', label: 'Rules', group: 'Project', visible: perm('rules.manage') },
  { id: 'time', label: 'Time & capacity', group: 'Project', visible: perm('user.view') },
  { id: 'production', label: 'Production', group: 'Project', visible: perm('role.manage') },
  { id: 'paths', label: 'Paths', group: 'Project', visible: boss },
  { id: 'cost', label: 'Cost', group: 'Project', visible: cap('cost.view') },
  { id: 'share', label: 'Review links', group: 'Project', visible: cap('share.create') },
  { id: 'audit', label: 'Audit', group: 'Project', visible: perm('role.manage') },
  {
    id: 'database',
    label: 'Database',
    group: 'Project',
    visible: (v) => v.isAdmin && perm('admin.db')(v),
  },
];

/** Section ids of the old pages. */
const ALIASES: Readonly<Record<string, string>> = { project: 'all_projects' };
const USERS_ALIASES: Readonly<Record<string, string>> = {
  '': 'accounts',
  users: 'people',
  departments: 'dept_people',
  project: 'production',
};

export function visibleSections(v: SettingsViewer): SettingsSection[] {
  return v.isClient
    ? SETTINGS_SECTIONS.filter((s) => s.id === 'appearance')
    : SETTINGS_SECTIONS.filter((s) => s.visible(v));
}

export function resolveSection(requested: string, shown: ReadonlyArray<SettingsSection>): string {
  const id = ALIASES[requested] ?? requested;
  return shown.some((s) => s.id === id) ? id : (shown[0]?.id ?? 'appearance');
}

/** Where an old address lives now, or null when it did not move. */
export function movedTo(path: string, search: string): string | null {
  const q = new URLSearchParams(search);
  const to = (section: string, extra: Record<string, string> = {}) =>
    `/settings?${new URLSearchParams({ section, ...extra }).toString()}`;
  switch (path) {
    case '/users': {
      const s = q.get('section') ?? q.get('tab') ?? '';
      return to(USERS_ALIASES[s] ?? s);
    }
    case '/admin':
      return to('roles');
    case '/project-settings': {
      const s = q.get('section') ?? 'general';
      return to(s === 'studios' ? 'project_studios' : s);
    }
    case '/cost': {
      const tab = q.get('tab');
      return to('cost', tab ? { tab } : {});
    }
    case '/super-cost':
      return '/costs';
    case '/share':
      return to('share');
    default:
      return null;
  }
}
