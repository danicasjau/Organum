import { describe, expect, it } from 'vitest';
import {
  movedTo,
  resolveSection,
  SETTINGS_PANELS,
  settingsSectionMovedTo,
  visiblePanels,
  visibleSections,
  type SettingsViewer,
} from './settingsSections';

const artist: SettingsViewer = {
  isSuper: false,
  isAdmin: false,
  isClient: false,
  capabilities: ['view', 'comment', 'edit', 'share.create'],
  permissions: { 'task.view': 'mine' },
};
const ids = (v: SettingsViewer) => visibleSections(v).map((s) => s.id);

describe('combined settings', () => {
  it('keeps executive and cost sections away from artists', () => {
    const shown = ids(artist);
    for (const id of ['accounts', 'studios', 'capabilities', 'email', 'general', 'cost', 'database']) {
      expect(shown).not.toContain(id);
    }
    expect(shown).toContain('appearance');
    expect(shown).toContain('credits');
  });
  it('cost and review links left Settings for the topbar', () => {
    expect(ids({ ...artist, isSuper: true })).not.toContain('cost');
    expect(ids({ ...artist, isSuper: true })).not.toContain('share');
    expect(settingsSectionMovedTo('cost', '?section=cost&tab=financing')).toBe(
      '/cost?tab=financing',
    );
    expect(settingsSectionMovedTo('share', '')).toBe('/share');
    expect(settingsSectionMovedTo('accounts', '')).toBeNull();
    expect(ids({ ...artist, isClient: true, capabilities: ['share.create'] })).toEqual([
      'appearance',
      'credits',
    ]);
  });
  it('the raw database is for Admin only, even for an Executive Producer', () => {
    const ep = { ...artist, isSuper: true, permissions: { 'admin.db': 'all' } };
    expect(ids(ep)).not.toContain('database');
    expect(ids({ ...ep, isAdmin: true })).toContain('database');
  });
  it('falls back to a section the person can open', () => {
    const shown = visibleSections(artist);
    expect(resolveSection('email', shown)).toBe(shown[0]?.id);
    expect(resolveSection('project', shown)).toBe('all_projects');
  });
  it('old addresses still work', () => {
    expect(movedTo('/users', '')).toBe('/settings?section=accounts');
    expect(movedTo('/users', '?section=roles')).toBe('/settings?section=roles');
    expect(movedTo('/users', '?tab=departments')).toBe('/settings?section=departments');
    expect(movedTo('/cost', '?tab=financing')).toBeNull();
    expect(movedTo('/super-cost', '')).toBe('/costs');
    expect(movedTo('/entities', '')).toBeNull();
  });
  it('related sections share one panel', () => {
    const panelOf = (id: string) =>
      SETTINGS_PANELS.find((p) => p.sections.some((s) => s.id === id))?.id;
    for (const id of ['members', 'roles', 'capabilities', 'time']) expect(panelOf(id)).toBe('users');
    for (const id of ['studios', 'project_studios']) expect(panelOf(id)).toBe(panelOf('linked_studios'));
    const all = SETTINGS_PANELS.flatMap((p) => p.sections.map((s) => s.id));
    expect(new Set(all).size).toBe(all.length);
    expect(visiblePanels(artist).every((p) => p.sections.length > 0)).toBe(true);
  });
  it('links to the panels that were merged still open', () => {
    const shown = visibleSections({ ...artist, permissions: { 'user.view': 'all' } });
    expect(resolveSection('people', shown)).toBe('accounts');
    expect(resolveSection('dept_people', shown)).toBe('departments');
  });
});
