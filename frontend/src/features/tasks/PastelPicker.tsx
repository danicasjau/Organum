import { ColorSwatch } from '../../components/ui';
import { PASTELS, pastelLabel, type PastelName } from '../../lib/palette';
import './PastelPicker.css';

/**
 * Pastel swatches for Gantt colours. With `followLabel`, a first swatch means "no colour of its
 * own" (null), e.g. a task that follows the project's base colour.
 */
export function PastelPicker({
  value,
  onChange,
  disabled = false,
  ariaLabel,
  followLabel,
  followColor,
}: {
  value: PastelName | null;
  onChange: (next: PastelName | null) => void;
  disabled?: boolean;
  ariaLabel: string;
  followLabel?: string;
  /** Colour shown on the "follow" swatch (the inherited colour). */
  followColor?: PastelName;
}) {
  return (
    <div className="org-pastels" role="radiogroup" aria-label={ariaLabel}>
      {followLabel !== undefined && (
        <span className="org-pastels__follow" data-selected={value === null ? 'true' : undefined}>
          <ColorSwatch
            color={`var(--pastel-${followColor ?? 'white'})`}
            shape="circle"
            selected={value === null}
            disabled={disabled}
            ariaLabel={followLabel}
            onClick={() => onChange(null)}
          />
        </span>
      )}
      {PASTELS.map((name) => (
        <ColorSwatch
          key={name}
          color={`var(--pastel-${name})`}
          shape="circle"
          selected={value === name}
          disabled={disabled}
          ariaLabel={pastelLabel(name)}
          onClick={() => onChange(name)}
        />
      ))}
    </div>
  );
}
