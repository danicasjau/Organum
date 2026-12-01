import {
  TEXT_SIZES,
  THEMES,
  useGui,
  type ControlStyle,
  type CornerStyle,
  type ThemeId,
} from '../../app/guiPrefs';
import {
  Badge,
  Button,
  Checkbox,
  Panel,
  SegmentedControl,
  Slider,
  Switch,
  Text,
  TextField,
} from '../../components/ui';
import { useState } from 'react';
import './GuiSettings.css';

/** Settings > GUI: theme, component style, corners, text size and density of this browser. */
export function GuiSettings() {
  const gui = useGui();
  const [on, setOn] = useState(true);
  const [level, setLevel] = useState(60);
  return (
    <div className="org-settings__content">
      <Panel title="Theme">
        <div className="org-gui__themes" role="radiogroup" aria-label="Theme">
          {THEMES.map((t) => (
            <button
              key={t.id}
              type="button"
              role="radio"
              aria-checked={gui.theme === t.id}
              className="org-gui__theme"
              onClick={() => gui.set({ theme: t.id as ThemeId })}
            >
              <span
                className="org-gui__swatch"
                data-theme={t.base}
                data-skin={t.skin}
                data-corners={t.corners}
                data-controls={t.controls}
                aria-hidden="true"
              >
                <span className="org-gui__swatch-bar" />
                <span className="org-gui__swatch-panel">
                  <span className="org-gui__swatch-line" />
                  <span className="org-gui__swatch-line" />
                  <span className="org-gui__swatch-btn" />
                </span>
              </span>
              <strong>{t.label}</strong>
              <Text size="sm" variant="muted">
                {t.hint}
              </Text>
            </button>
          ))}
        </div>
      </Panel>

      <Panel title="Components">
        <div className="org-xform">
          <Text>Buttons and fields</Text>
          <SegmentedControl<ControlStyle>
            ariaLabel="Component style"
            value={gui.controls}
            onChange={(controls) => gui.set({ controls })}
            options={[
              { value: 'auto', label: 'From theme' },
              { value: 'bevel', label: 'Bevel' },
              { value: 'flat', label: 'Flat' },
              { value: 'soft', label: 'Soft' },
              { value: 'outline', label: 'Outline' },
            ]}
          />
          <Text>Corners</Text>
          <SegmentedControl<CornerStyle>
            ariaLabel="Corners"
            value={gui.corners}
            onChange={(corners) => gui.set({ corners })}
            options={[
              { value: 'auto', label: 'From theme' },
              { value: 'square', label: 'Square' },
              { value: 'soft', label: 'Soft' },
              { value: 'round', label: 'Round' },
            ]}
          />
          <Text>Spacing</Text>
          <SegmentedControl
            ariaLabel="Spacing"
            value={gui.density}
            onChange={(density) => gui.set({ density })}
            options={[
              { value: 'compact', label: 'Compact' },
              { value: 'comfortable', label: 'Comfortable' },
            ]}
          />
          <Text>Text size</Text>
          <SegmentedControl
            ariaLabel="Text size"
            value={String(gui.textSize)}
            onChange={(v) => gui.set({ textSize: Number(v) })}
            options={TEXT_SIZES.map((n) => ({ value: String(n), label: `${n}%` }))}
          />
          <Text>Projects window</Text>
          <SegmentedControl
            ariaLabel="Projects window layout"
            value={gui.projectsLayout}
            onChange={(projectsLayout) => gui.set({ projectsLayout })}
            options={[
              { value: 'grid', label: 'Grid' },
              { value: 'list', label: 'List' },
            ]}
          />
        </div>
      </Panel>

      <Panel title="Preview">
        <div className="org-xpage__bar">
          <Button>Button</Button>
          <Button variant="primary">Primary</Button>
          <Button variant="approve">Approve</Button>
          <Button variant="danger">Delete</Button>
          <Button disabled>Disabled</Button>
          <Badge tone="accent">Badge</Badge>
          <Switch ariaLabel="Preview switch" checked={on} onChange={setOn} />
          <Checkbox label="Checkbox" checked={on} onChange={setOn} />
          <TextField aria-label="Preview field" placeholder="Text field" />
        </div>
        <Slider ariaLabel="Preview slider" value={level} min={0} max={100} onChange={setLevel} />
      </Panel>

      <div className="org-xpage__bar">
        <Button
          onClick={() =>
            gui.set({
              theme: 'dark',
              controls: 'auto',
              corners: 'auto',
              density: 'compact',
              textSize: 100,
              projectsLayout: 'grid',
            })
          }
        >
          Restore defaults
        </Button>
        <Text variant="muted">Saved in this browser, for this computer only.</Text>
      </div>
    </div>
  );
}
