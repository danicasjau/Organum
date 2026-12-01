import { useState } from 'react';
import { Button, Checkbox, Icon, Popover, SearchField } from '../../components/ui';

/** Dropdown with a search box and checkboxes. */
export function MultiSelect({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: ReadonlyArray<{ value: string; label: string }>;
  value: ReadonlyArray<string>;
  onChange: (next: string[]) => void;
}) {
  const [query, setQuery] = useState('');
  const text = query.trim().toLowerCase();
  return (
    <Popover
      trigger={
        <Button size="sm">
          {value.length ? `${label} (${value.length})` : label}
          <Icon name="chevron-down" size="sm" />
        </Button>
      }
    >
      <div className="org-xmulti">
        <SearchField value={query} onChange={setQuery} placeholder={`Find ${label.toLowerCase()}`} />
        <div className="org-xmulti__list">
          {options
            .filter((o) => o.label.toLowerCase().includes(text))
            .map((o) => (
              <Checkbox
                key={o.value}
                label={o.label}
                checked={value.includes(o.value)}
                onChange={(on) =>
                  onChange(on ? [...value, o.value] : value.filter((v) => v !== o.value))
                }
              />
            ))}
        </div>
        {value.length > 0 && (
          <Button size="sm" onClick={() => onChange([])}>
            Clear
          </Button>
        )}
      </div>
    </Popover>
  );
}

/** Download buttons: plain links, so the browser handles the file. */
export function ExportLinks({ url, label }: { url: (fmt: string) => string; label: string }) {
  return (
    <span className="org-xpage__bar" role="group" aria-label={`Export ${label}`}>
      {(['csv', 'xlsx', 'pdf'] as const).map((f) => (
        <a key={f} className="org-btn" data-size="sm" href={url(f)} download>
          {f === 'xlsx' ? 'Excel' : f.toUpperCase()}
        </a>
      ))}
    </span>
  );
}

export function AlertIcon({ alert }: { alert: 'red' | 'yellow' | null | undefined }) {
  if (!alert) return null;
  const label = alert === 'red' ? 'Requirement needed' : 'Blocked by another requirement';
  return (
    <span className="org-cost-alert" data-alert={alert} title={label}>
      <Icon name={alert === 'red' ? 'alert' : 'lock'} size="sm" />
      <span className="org-cost-alert__text">{label}</span>
    </span>
  );
}
