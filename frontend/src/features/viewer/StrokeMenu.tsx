import { useRef, useState, type ReactNode } from 'react';
import { Checkbox, ColorPicker, PointPopover, Slider, Stack, Text } from '../../components/ui';
import { useViewerStore } from './viewerStore';

/** Viewer canvas: right click opens the pen settings (opacity, size and colour). */
export function StrokeMenu({ enabled, children }: { enabled: boolean; children: ReactNode }) {
  const [at, setAt] = useState<{ x: number; y: number } | null>(null);
  const down = useRef<{ x: number; y: number } | null>(null);
  const color = useViewerStore((s) => s.strokeColor);
  const setColor = useViewerStore((s) => s.setStrokeColor);
  const size = useViewerStore((s) => s.strokeSize);
  const setSize = useViewerStore((s) => s.setStrokeSize);
  const opacity = useViewerStore((s) => s.strokeOpacity);
  const setOpacity = useViewerStore((s) => s.setStrokeOpacity);
  const fill = useViewerStore((s) => s.closedFill);
  const setFill = useViewerStore((s) => s.setClosedFill);
  return (
    <div
      className="org-viewer-viewport-main"
      onPointerDownCapture={(e) => {
        down.current = e.button === 2 ? { x: e.clientX, y: e.clientY } : null;
        // The canvas captures the pointer, so the popup never hears this click: close it here.
        // (Clicks in the popup reach this handler through the portal: those are not in the viewer.)
        if (e.button !== 2 && at && e.currentTarget.contains(e.target as Node)) setAt(null);
      }}
      onContextMenu={(e) => {
        const from = down.current;
        const dragged = from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > 4;
        const target = e.target as HTMLElement;
        // Alt + right drag moves the 3D camera; text fields, selected text and portals keep theirs.
        if (
          !enabled ||
          e.altKey ||
          dragged ||
          (e.buttons & 1) !== 0 ||
          !e.currentTarget.contains(target) ||
          target.closest('input, textarea, button, [role="slider"]') ||
          window.getSelection()?.toString()
        ) {
          return;
        }
        e.preventDefault();
        setAt({ x: e.clientX, y: e.clientY });
      }}
    >
      {children}
      <PointPopover at={at} onClose={() => setAt(null)} label="Pen settings">
        <Stack gap="2" className="org-strokemenu">
          <Text size="sm" variant="muted">
            Pen
          </Text>
          <Slider
            label="Opacity"
            ariaLabel="Stroke opacity slider"
            value={Math.round(opacity * 100)}
            baselineValue={100}
            min={5}
            max={100}
            step={1}
            mode="int"
            unit="%"
            onChange={(v) => setOpacity(v / 100)}
          />
          <Slider
            label="Size"
            ariaLabel="Stroke size slider"
            value={size}
            baselineValue={3}
            min={1}
            max={512}
            logarithmic
            mode="int"
            unit=" px"
            onChange={setSize}
          />
          <ColorPicker ariaLabel="Pen color" value={color} onChange={setColor} />
          <Checkbox checked={fill} onChange={setFill} label="20% fill on closed shapes" />
        </Stack>
      </PointPopover>
    </div>
  );
}
