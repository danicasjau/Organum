/** Global facts about the signed-in person (the server enforces all of them). */
export interface PanelViewer {
  isSuper: boolean;
  capabilities: ReadonlyArray<string>;
}

export interface RegisteredPanel {
  id: string;
  label: string;
  route: string;
  /** Path prefixes that mark this panel as active. */
  matches: ReadonlyArray<string>;
  visibleFor?: (permissions: Record<string, string>, who: PanelViewer) => boolean;
}

const registry: RegisteredPanel[] = [];

export function registerPanel(panel: RegisteredPanel): void {
  if (!registry.some((p) => p.id === panel.id)) {
    registry.push(panel);
  }
}

export function getRegisteredPanels(): ReadonlyArray<RegisteredPanel> {
  return registry;
}

export function getVisiblePanels(
  permissions: Record<string, string> | undefined,
  who: PanelViewer,
): ReadonlyArray<RegisteredPanel> {
  if (!permissions) return [];
  return registry.filter((p) => (p.visibleFor ? p.visibleFor(permissions, who) : true));
}

const granted = (perms: Record<string, string>, key: string) => (perms[key] ?? 'none') !== 'none';

registerPanel({
  id: 'entities',
  label: 'ENTITIES',
  route: '/entities',
  matches: ['/entities', '/viewer'],
});
registerPanel({
  id: 'tasks',
  label: 'TASKS',
  route: '/tasks',
  matches: ['/tasks'],
  visibleFor: (perms) => granted(perms, 'task.view'),
});
registerPanel({
  id: 'users',
  label: 'USERS',
  route: '/users',
  matches: ['/users', '/admin'],
  visibleFor: (perms) =>
    granted(perms, 'user.view') || granted(perms, 'role.manage') || granted(perms, 'rules.manage'),
});
registerPanel({
  id: 'project',
  label: 'PROJECT SETTINGS',
  route: '/project-settings',
  matches: ['/project-settings'],
  visibleFor: (_perms, who) => who.isSuper,
});
registerPanel({
  id: 'cost',
  label: 'COST CONTROL',
  route: '/cost',
  matches: ['/cost'],
  visibleFor: (_perms, who) => who.isSuper || who.capabilities.includes('cost.view'),
});
registerPanel({
  id: 'super',
  label: 'ALL COSTS',
  route: '/super-cost',
  matches: ['/super-cost'],
  visibleFor: (_perms, who) => who.isSuper,
});
registerPanel({
  id: 'share',
  label: 'SHARE',
  route: '/share',
  matches: ['/share'],
  visibleFor: (_perms, who) => who.capabilities.includes('share.create'),
});
