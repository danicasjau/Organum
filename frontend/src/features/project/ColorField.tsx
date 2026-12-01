import { useRef } from 'react';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { cssColor } from '../../lib/api/v04';

const SERIES = Array.from({ length: 7 }, (_, i) => `--series-${i + 1}`);

function Swatch({
  color,
  selected,
  onClick,
}: {
  color: string;
  selected: boolean;
  onClick: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useCssVarRef(ref, '--swatch-color', cssColor(color));
  return (
    <button
      ref={ref}
      type="button"
      className="org-swatch"
      aria-label={color}
      aria-pressed={selected}
      data-selected={selected ? 'true' : undefined}
      onClick={onClick}
    />
  );
}

/** Theme-aware colour choice: stores token names, so colours follow the theme. */
export function ColorField({
  value,
  onChange,
}: {
  value: string;
  onChange: (color: string) => void;
}) {
  return (
    <span className="org-xpage__bar" role="group" aria-label="Color">
      {SERIES.map((c) => (
        <Swatch key={c} color={c} selected={c === value} onClick={() => onChange(c)} />
      ))}
    </span>
  );
}
