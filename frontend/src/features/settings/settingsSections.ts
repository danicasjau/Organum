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
  /** Name of the tab inside its panel. */
  label: string;
  /** It shows and changes the selected project. */
  project?: boolean;
  visible: (v: SettingsViewer) => boolean;
}

/** A panel groups the sections that belong together; each one is a tab of the panel. */
export interface SettingsPanel {
  id: string;
  label: string;
  group: 'Organization' | 'Project' | 'Application';
  sections: ReadonlyArray<SettingsSection>;
}

const perm = (key: string) => (v: SettingsViewer) => (v.permissions[key] ?? 'none') !== 'none';
const cap = (key: string) => (v: SettingsViewer) => v.isSuper || v.capabilities.includes(key);
const all = () => true;
const boss = (v: SettingsViewer) => v.isSuper;

export const SETTINGS_PANELS: ReadonlyArray<SettingsPanel> = [
  {
    id: 'users',
    label: 'Users & permissions',
    group: 'Organization',
    sections: [
      { id: 'accounts', label: 'Users', project: true, visible: perm('user.view') },
      { id: 'members', label: 'Members & permissions', project: true, visible: cap('user.manage') },
      { id: 'roles', label: 'Roles', project: true, visible: perm('role.manage') },
      { id: 'capabilities', label: 'Role limits', visible: boss },
      { id: 'floors', label: 'Minimum levels', project: true, visible: perm('role.manage') },
      { id: 'time', label: 'Team time', project: true, visible: perm('user.view') },
    ],
  },
  {
    id: 'companies_studios',
    label: 'Companies & studios',
    group: 'Organization',
    sections: [
      { id: 'companies', label: 'Companies', project: true, visible: perm('user.view') },
      { id: 'studios', label: 'Studios', visible: boss },
      { id: 'project_studios', label: 'Shares of the project', project: true, visible: boss },
    ],
  },
  {
    id: 'departments_tasks',
    label: 'Departments & tasks',
    group: 'Organization',
    sections: [
      {
        id: 'departments',
        label: 'Departments',
        project: true,
        visible: (v) => perm('entity.manage')(v) || perm('user.view')(v),
      },
      { id: 'entity_types', label: 'Entity types', project: true, visible: perm('entity.manage') },
      { id: 'default_tasks', label: 'Default tasks', project: true, visible: perm('entity.manage') },
      { id: 'dep_templates', label: 'Dependencies', project: true, visible: perm('entity.manage') },
      { id: 'default_departments', label: 'New projects', visible: boss },
    ],
  },
  {
    id: 'project_general',
    label: 'General',
    group: 'Project',
    sections: [
      { id: 'general', label: 'General', project: true, visible: boss },
      { id: 'production', label: 'Production', project: true, visible: perm('role.manage') },
      { id: 'paths', label: 'Paths', project: true, visible: boss },
      { id: 'rules', label: 'Rules', project: true, visible: perm('rules.manage') },
    ],
  },
  {
    id: 'audit_database',
    label: 'Audit & database',
    group: 'Project',
    sections: [
      { id: 'audit', label: 'Audit of the project', project: true, visible: perm('role.manage') },
      { id: 'audit_all', label: 'Audit of everything', visible: boss },
      {
        id: 'database',
        label: 'Database',
        project: true,
        visible: (v) => v.isAdmin && perm('admin.db')(v),
      },
    ],
  },
  {
    id: 'gui',
    label: 'GUI',
    group: 'Application',
    sections: [{ id: 'appearance', label: 'GUI', visible: all }],
  },
  {
    id: 'projects',
    label: 'All projects',
    group: 'Application',
    sections: [{ id: 'all_projects', label: 'All projects', visible: all }],
  },
  {
    id: 'system',
    label: 'Programs & system',
    group: 'Application',
    sections: [
      { id: 'applications', label: 'Applications', visible: boss },
      { id: 'detection', label: 'Detection', visible: boss },
      { id: 'calendar', label: 'Calendars & Gantts', visible: boss },
      { id: 'email', label: 'Email', visible: boss },
    ],
  },
];

/** Cost and Review links moved from Settings to the topbar of the project. */
export function settingsSectionMovedTo(section: string, search: string): string | null {
  if (section === 'cost') {
    const tab = new URLSearchParams(search).get('tab');
    return tab ? `/cost?tab=${encodeURIComponent(tab)}` : '/cost';
  }
  if (section === 'share') return '/share';
  return null;
}

/** Section ids of the old pages. */
const ALIASES: Readonly<Record<string, string>> = {
  project: 'all_projects',
  people: 'accounts',
  dept_people: 'departments',
  gui: 'appearance',
};
const USERS_ALIASES: Readonly<Record<string, string>> = {
  '': 'accounts',
  users: 'accounts',
  project: 'production',
};

/** Panels with at least one section the person can open, with only those sections. */
export function visiblePanels(v: SettingsViewer): SettingsPanel[] {
  return SETTINGS_PANELS.map((p) => ({
    ...p,
    sections: p.sections.filter((s) => (v.isClient ? s.id === 'appearance' : s.visible(v))),
  })).filter((p) => p.sections.length > 0);
}

export function visibleSections(v: SettingsViewer): SettingsSection[] {
  return visiblePanels(v).flatMap((p) => p.sections);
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
      return to(USERS_ALIASES[s] ?? ALIASES[s] ?? s);
    }
    case '/admin':
      return to('roles');
    case '/project-settings': {
      const s = q.get('section') ?? 'general';
      return to(s === 'studios' ? 'project_studios' : s);
    }
    case '/super-cost':
      return '/costs';
    default:
      return null;
  }
}
