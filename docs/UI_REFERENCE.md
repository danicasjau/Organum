# UI reference

Design tokens, component library and rules for extending the interface.

## Design Token Reference (`frontend/src/components/ui/styles/tokens.css`)

### 60-30-10 Color System
- **60% Dominant:** `--surface-panel` (`#1E293B` dark / `#E2E8F0` light), `--surface-window` (`#172033` / `#CBD5E1`)
- **30% Secondary Recessed:** `--surface-field` (`#0F172A` / `#F8FAFC`)
- **10% Accents:** `--accent` (`#8B5CF6` / `#7C3AED`), `--btn-primary-bg` (`#7C3AED`), `--success` (`#10B981` / `#059669`)

### Z-index Scale (CR04)
Floating UI is portaled to `<body>`; stacking comes only from tokens (lint rule `organum/z-index-token`):
`--z-base` 0 · `--z-local-1..5` (inside a widget) · `--z-dock` 50 · `--z-dialog` 100 · `--z-popover` 200 ·
`--z-menu` 300 · `--z-tooltip` 400 · `--z-toast` 500. `--highlight` is the yellow selection/linked
state colour (borders only, always paired with a shape or text cue).

### Spacing & Sizing (§10)

| Element | Token | Compact Value |
|---|---|---|
| Base Spacing Scale | `--space-1` .. `--space-6` | `2px, 4px, 6px, 8px, 12px, 16px` |
| Control Height | `--ctl-h` | `20px` (`24px` comfortable) |
| Topbar / Viewer Rows | `--topbar-h` / `--viewer-row-h` | `30px` / `24px` (Ev `190px`, G/Sat/Hue `170px`) |
| ToolStrip | `--toolstrip-w` | `34px` (`22x22px` buttons in `3px` wells, `8px` group gap) |
| LayerStrip | `--layerstrip-h` / `--layer-thumb` | `88px` / `56px` (`44px` S, `72px` L) |
| Panel Title Bar | `--panel-title-h` | `18px` (`0 var(--space-3)`) |
| StatusBar | `--statusbar-h` | `20px` |
| Timebar / AudioStrip | `--timebar-h` / `--audiostrip-h` | `28px` / `32px` |

## Component Library API (`frontend/src/components/ui`)

| Component | Key Props | Features |
|---|---|---|
| `Button` | `variant`, `size`, `pressed`, `error`, `forceState` | 2-stop bevel, WCAG AA semantic fills, toggle state |
| `NumberField` | `mode`, `value`, `baselineValue`, `min`, `max`, `step`, `precision`, `unit`, `showSteppers` | Horizontal drag scrub (`Shift` ×10, `Ctrl` ×0.1), math expressions (`2*3.5`), wheel, dirty bar + reset, context menu |
| `Slider` / `RangeSlider` | `value`, `min`, `max`, `logarithmic`, `showTicks` | Paired `NumberField`, keyboard arrows, log scale |
| `VectorField` / `ColorField` | `values`, `lockable`, `rgba` | XYZ axis indicators, uniform lock toggle, RGBA swatch popover |
| `AngleDial` / `Knob` / `Stepper` / `CurveRamp` | `value`, `points`, `onChange` | SVG radial/ramp editing, Shift 15° snap, presets |
| `Select` / `SearchField` | `options`, `filterable`, `debounceMs`, `captureCtrlF` | Filterable popup, keyboard navigation, match counter |
| `StatusChip` / `PriorityMarker` / `ViewSwitcher` | `status`, `compact`, `priority`, `items`, `activeId` | Non-color-only glyphs (`○▷▶↺◆◈★✓❚❚`), priority markers (`▲`, `■ STOP`), 2002 workspace switcher |
| `PropertyEditor` / `PropertyRow` | `groups`, `dirty`, `onReset` | 35/65 split, search filter, "Modified" filter, dirty indicator |
| `DataGrid` / `SceneFileIcon` | `columns`, `rows`, `extension`, `customIconUrl` | Virtualized grid + 32px family-coded DCC badges |
| `Charts` (`LineChart`, `ScatterPlot`, `BarChart`, `Histogram`, `Heatmap`, `Sparkline`, `GaugeBar`, `NodeGraph`) | `series` / `channels` / `matrix` / `nodes` | Zero animation, 1px 30% grid, mono ticks, max 8 token series + dash patterns, hover readout |
| `Telemetry` (`JobQueue`, `LogConsole`) | `jobs` / `entries` | Background job progress bars & searchable monospace log console |
| `Panel` / `Tabs` / `Toolbar` / `ToolStrip` / `Topbar` / `MenuBar` / `Timebar` / `TransportControls` / `AudioWaveformStrip` / `Dialog` / `Popover` / `Tooltip` / `StatusBar` / `Banner` / `ToastProvider` | Standard composition props | Radix accessible overlays, adaptive frame-tick ruler, synchronized audio strip, 1px hard popup shadow |

## Extending ORGANUM

- **Add a UI Component:** Create `frontend/src/components/ui/<Name>/<Name>.tsx` and `<Name>.css` inside `@layer components`, using only variables from `tokens.css` (Stylelint enforces zero raw colors, zero raw px > 1px, `transition: none`, and zero JSX `style={}`). Export it from `frontend/src/components/ui/index.ts`.
- **Add a Format Handler / Viewer Module:** See [`docs/ADDING_A_VIEWER_MODULE.md`](docs/ADDING_A_VIEWER_MODULE.md).
- **Theming:** Set `data-theme="dark"` or `data-theme="light"` and `data-density="compact"` or `data-density="comfortable"` on `<html>`. Only `tokens.css` values change.

## Do / Don't Checklist

- **DO** use `tokens.css` variables for all colors, spacing, radii, and fonts.
- **DO** support full keyboard operation, `focus-visible` rings, and ARIA roles.
- **DO NOT** use inline JSX `style={}`, Tailwind, CSS-in-JS, blur, or CSS transitions.
- **DO NOT** integrate or stub any excluded format listed in `docs/DEPENDENCIES.md` / project spec §6.3.
