import { describe, expect, it } from 'vitest';
import { applyGui, DEFAULT_GUI, parseGuiPrefs, THEMES } from './guiPrefs';

describe('GUI preferences', () => {
  it('ignores unreadable or invalid values', () => {
    expect(parseGuiPrefs('{oops')).toEqual(DEFAULT_GUI);
    expect(parseGuiPrefs('null')).toEqual(DEFAULT_GUI);
    expect(parseGuiPrefs('{"theme":"pink","textSize":9000}')).toEqual(DEFAULT_GUI);
  });
  it('keeps the theme chosen before this panel existed', () => {
    expect(parseGuiPrefs(null, 'light').theme).toBe('light');
    expect(parseGuiPrefs('{"theme":"ultra"}', 'light').theme).toBe('ultra');
  });
  it('a theme sets its own controls and corners unless they were chosen', () => {
    const el = document.documentElement;
    for (const t of THEMES) {
      applyGui({ ...DEFAULT_GUI, theme: t.id });
      expect([el.dataset.theme, el.dataset.controls, el.dataset.corners]).toEqual([t.base, t.controls, t.corners]);
    }
    applyGui({ ...DEFAULT_GUI, theme: 'g-dark', controls: 'outline', corners: 'square' });
    expect([el.dataset.controls, el.dataset.corners]).toEqual(['outline', 'square']);
  });
});
