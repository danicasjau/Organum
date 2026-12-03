import { create } from 'zustand';

/** Look of the interface. Saved in this browser; everything is applied as attributes on <html>. */
export type ThemeId = 'dark' | 'light' | 'ultra' | 'g-dark' | 'g-light';
export type ControlStyle = 'auto' | 'bevel' | 'flat' | 'soft' | 'outline';
export type CornerStyle = 'auto' | 'square' | 'soft' | 'round';
export type Density = 'compact' | 'comfortable';
export type ProjectsLayout = 'grid' | 'list';

export interface GuiPrefs {
  theme: ThemeId;
  controls: ControlStyle;
  corners: CornerStyle;
  density: Density;
  /** Percent of the normal text size. */
  textSize: number;
  projectsLayout: ProjectsLayout;
}

interface ThemeInfo {
  id: ThemeId;
  label: string;
  hint: string;
  base: 'dark' | 'light';
  skin: 'classic' | 'ultra' | 'g';
  controls: Exclude<ControlStyle, 'auto'>;
  corners: Exclude<CornerStyle, 'auto'>;
  /** Where the sun / moon button of the topbar goes. */
  toggle: ThemeId;
}

export const THEMES: ReadonlyArray<ThemeInfo> = [
  { id: 'dark', label: 'Dark', hint: 'Matte control panel', base: 'dark', skin: 'classic', controls: 'bevel', corners: 'square', toggle: 'light' },
  { id: 'light', label: 'White', hint: 'Paper control panel', base: 'light', skin: 'classic', controls: 'bevel', corners: 'square', toggle: 'dark' },
  { id: 'ultra', label: 'Ultra dark', hint: 'Black and flat, modern', base: 'dark', skin: 'ultra', controls: 'flat', corners: 'soft', toggle: 'light' },
  { id: 'g-dark', label: 'G dark', hint: 'Modern and rounded', base: 'dark', skin: 'g', controls: 'soft', corners: 'round', toggle: 'g-light' },
  { id: 'g-light', label: 'G white', hint: 'Modern and rounded', base: 'light', skin: 'g', controls: 'soft', corners: 'round', toggle: 'g-dark' },
];

export const TEXT_SIZES = [85, 100, 115, 130, 150] as const;

export const DEFAULT_GUI: GuiPrefs = {
  theme: 'dark',
  controls: 'auto',
  corners: 'auto',
  density: 'compact',
  textSize: 100,
  projectsLayout: 'grid',
};

const KEY = 'organum.gui';
const LEGACY_THEME_KEY = 'organum.theme';

export const themeInfo = (id: ThemeId): ThemeInfo => THEMES.find((t) => t.id === id) ?? THEMES[0]!;

function oneOf<T>(value: unknown, allowed: ReadonlyArray<T>, fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

/** Saved preferences may be old or edited by hand: keep only what is valid. */
export function parseGuiPrefs(raw: string | null, legacyTheme: string | null = null): GuiPrefs {
  let o: Record<string, unknown> = {};
  try {
    const parsed: unknown = JSON.parse(raw ?? '{}');
    if (parsed && typeof parsed === 'object') o = parsed as Record<string, unknown>;
  } catch {
    // Not readable: use the defaults.
  }
  const d = DEFAULT_GUI;
  return {
    theme: oneOf(o.theme ?? legacyTheme, THEMES.map((t) => t.id), d.theme),
    controls: oneOf(o.controls, ['auto', 'bevel', 'flat', 'soft', 'outline'], d.controls),
    corners: oneOf(o.corners, ['auto', 'square', 'soft', 'round'], d.corners),
    density: oneOf(o.density, ['compact', 'comfortable'], d.density),
    textSize: oneOf<number>(o.textSize, TEXT_SIZES, d.textSize),
    projectsLayout: oneOf(o.projectsLayout, ['grid', 'list'], d.projectsLayout),
  };
}

/** Tokens that follow the text size: the text itself and the boxes that must hold it. */
const SCALED = [
  '--font-size', '--font-size-sm', '--font-size-lg', '--font-size-xl', '--font-size-logo',
  '--font-size-title', '--font-size-label', '--font-size-stat', '--font-size-name',
  '--font-size-xs', '--font-size-2xs', '--ctl-h-sm', '--ctl-h', '--ctl-h-lg', '--min-hit',
  '--header-h', '--panel-title-h', '--tab-h', '--menubar-h', '--topbar-h', '--panelswitch-h',
  '--statusbar-h', '--menu-item-h', '--chip-h', '--status-chip-h', '--priority-h', '--badge-cap-h',
  '--viewer-row-h', '--row-h', '--picker-row-h', '--filterbar-h',
];

export function applyGui(p: GuiPrefs): void {
  const el = document.documentElement;
  const t = themeInfo(p.theme);
  el.setAttribute('data-theme', t.base);
  el.setAttribute('data-skin', t.skin);
  el.setAttribute('data-controls', p.controls === 'auto' ? t.controls : p.controls);
  el.setAttribute('data-corners', p.corners === 'auto' ? t.corners : p.corners);
  el.setAttribute('data-density', p.density);
  for (const name of SCALED) el.style.removeProperty(name);
  if (p.textSize === 100) return;
  const css = getComputedStyle(el);
  const sizes = SCALED.map((name) => [name, parseFloat(css.getPropertyValue(name))] as const);
  for (const [name, px] of sizes) {
    if (Number.isFinite(px)) el.style.setProperty(name, `${Math.round(px * p.textSize) / 100}px`);
  }
}

function load(): GuiPrefs {
  try {
    return parseGuiPrefs(localStorage.getItem(KEY), localStorage.getItem(LEGACY_THEME_KEY));
  } catch {
    return DEFAULT_GUI;
  }
}

interface GuiState extends GuiPrefs {
  set: (patch: Partial<GuiPrefs>) => void;
  toggleTheme: () => void;
}

export const useGui = create<GuiState>((set, get) => ({
  ...load(),
  set: (patch) => {
    set(patch);
    const { theme, controls, corners, density, textSize, projectsLayout } = get();
    const prefs: GuiPrefs = { theme, controls, corners, density, textSize, projectsLayout };
    applyGui(prefs);
    try {
      localStorage.setItem(KEY, JSON.stringify(prefs));
      localStorage.setItem(LEGACY_THEME_KEY, themeInfo(theme).base);
    } catch {
      // Storage is off: the choice lasts until the page is closed.
    }
  },
  toggleTheme: () => get().set({ theme: themeInfo(get().theme).toggle }),
}));
