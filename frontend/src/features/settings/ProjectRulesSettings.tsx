import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import {
  Badge,
  Banner,
  Button,
  Panel,
  Select,
  Text,
  TextField,
  useToast,
} from '../../components/ui';
import { apiClient } from '../../lib/api/client';
import { errorText, roleLabel, v04, type EntityOptions, type FloorRule } from '../../lib/api/v04';
import { useProjectStore } from '../project/projectStore';
import { FLOOR_RULES } from '../users/PersonPanels';
import '../project/project.css';

/** Role levels (power) people pick a minimum from. */
const LEVELS: ReadonlyArray<[string, number]> = [
  ['artist', 40],
  ['lead', 50],
  ['supervisor', 60],
  ['director', 75],
  ['producer', 80],
  ['admin', 100],
];

const HELP: Record<FloorRule, string> = {
  'entity.create': 'New entities and folders.',
  'entity.modify': 'Rename, move, delete, tags, data, thumbnail and departments of entities.',
  'task.modify': 'Create and delete tasks, and change their fields, dates, people and dependencies.',
};

/** Settings > Users & permissions > Minimum levels (selected project). */
export function FloorsSettings() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const project = useProjectStore((s) => s.activeProjectUuid) ?? '';
  const { data } = useQuery({
    queryKey: ['floors', project],
    queryFn: () => v04.floors(project),
    enabled: Boolean(project),
  });
  const [draft, setDraft] = useState<Partial<Record<FloorRule, number>>>({});
  const value = (rule: FloorRule) => draft[rule] ?? data?.floors[rule] ?? 50;
  const dirty = Object.keys(draft).length > 0;
  const save = async () => {
    try {
      await v04.putFloors(project, draft);
      setDraft({});
      await queryClient.invalidateQueries();
      toast.push('success', 'Minimum levels saved');
    } catch (err) {
      toast.push('danger', errorText(err));
    }
  };
  return (
    <div className="org-xpage">
      <Banner severity="info">
        A role permission is not enough for these: the person also needs this level in the project.
        In Users, one person can still be allowed or denied each one.
      </Banner>
      <div className="org-xbox">
        <div className="org-xform">
          {FLOOR_RULES.map(([rule, label]) => (
            <FloorRow
              key={rule}
              label={label}
              help={HELP[rule]}
              value={value(rule)}
              onChange={(v) => setDraft((d) => ({ ...d, [rule]: v }))}
            />
          ))}
        </div>
        <div className="org-xpage__bar">
          <Button variant="primary" disabled={!dirty} onClick={() => void save()}>
            Save
          </Button>
          <Button disabled={!dirty} onClick={() => setDraft({})}>
            Discard
          </Button>
        </div>
      </div>
    </div>
  );
}

function FloorRow({
  label,
  help,
  value,
  onChange,
}: {
  label: string;
  help: string;
  value: number;
  onChange: (v: number) => void;
}) {
  const known = LEVELS.some(([, p]) => p === value);
  return (
    <>
      <Text>{label}</Text>
      <div className="org-xpage__bar">
        <Select
          ariaLabel={`Minimum level to ${label.toLowerCase()}`}
          value={String(value)}
          onChange={(v) => onChange(Number(v))}
          options={[
            ...LEVELS.map(([role, power]) => ({
              value: String(power),
              label: `${roleLabel(role)} and above (${power})`,
            })),
            ...(known ? [] : [{ value: String(value), label: `Power ${value}` }]),
          ]}
        />
        <Text variant="muted">{help}</Text>
      </div>
    </>
  );
}

/** Settings > Departments & tasks > Entity types: the list of types and their department presets. */
export function EntityTypesSettings() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const project = useProjectStore((s) => s.activeProjectUuid) ?? '';
  const { data } = useQuery({
    queryKey: ['entity-options', project],
    queryFn: () => v04.entityOptions(project),
    enabled: Boolean(project),
  });
  const { data: departments = [] } = useQuery({
    queryKey: ['departments', project],
    queryFn: () => apiClient.listDepartments(project),
    enabled: Boolean(project),
  });
  const [draft, setDraft] = useState<EntityOptions | null>(null);
  const [newType, setNewType] = useState('');
  useEffect(() => setDraft(null), [project]);
  const shown = draft ?? data ?? { types: [], presets: {} };
  const active = departments.filter((d) => d.is_active);
  const nameOf = (id: string) => departments.find((d) => d.id === id)?.name ?? '?';
  const change = (next: EntityOptions) => setDraft(next);

  const addType = () => {
    const name = newType.trim();
    if (!name || shown.types.some((t) => t.toLowerCase() === name.toLowerCase())) return;
    change({ ...shown, types: [...shown.types, name], presets: { ...shown.presets, [name]: [] } });
    setNewType('');
  };
  const save = async () => {
    try {
      await v04.putEntityOptions(project, shown);
      setDraft(null);
      await queryClient.invalidateQueries({ queryKey: ['entity-options', project] });
      toast.push('success', 'Entity types saved');
    } catch (err) {
      toast.push('danger', errorText(err));
    }
  };

  return (
    <div className="org-xpage">
      <Text variant="muted">
        Types offered in New entity. Choosing a type there adds its departments; they can still be
        changed one by one.
      </Text>
      <form
        className="org-xpage__bar"
        onSubmit={(e) => {
          e.preventDefault();
          addType();
        }}
      >
        <TextField
          aria-label="New entity type"
          placeholder="Character, Prop, Shot…"
          value={newType}
          onChange={(e) => setNewType(e.target.value)}
        />
        <Button type="submit" disabled={!newType.trim()}>
          Add type
        </Button>
        <span className="org-xpage__grow" />
        <Button variant="primary" disabled={!draft} onClick={() => void save()}>
          Save
        </Button>
        <Button disabled={!draft} onClick={() => setDraft(null)}>
          Discard
        </Button>
      </form>
      {shown.types.length === 0 && <Text variant="muted">No entity types yet.</Text>}
      {shown.types.map((type) => {
        const ids = shown.presets[type] ?? [];
        const setIds = (next: string[]) =>
          change({ ...shown, presets: { ...shown.presets, [type]: next } });
        return (
          <Panel
            key={type}
            title={type}
            headerRight={
              <Button
                size="sm"
                aria-label={`Remove type ${type}`}
                onClick={() => {
                  const presets = { ...shown.presets };
                  delete presets[type];
                  change({ types: shown.types.filter((t) => t !== type), presets });
                }}
              >
                Remove
              </Button>
            }
          >
            <div className="org-xpage__bar">
              {ids.map((id) => (
                <Badge key={id} tone="neutral">
                  {nameOf(id)}{' '}
                  <button
                    type="button"
                    className="org-edialog__tag-x"
                    aria-label={`Remove ${nameOf(id)} from ${type}`}
                    onClick={() => setIds(ids.filter((x) => x !== id))}
                  >
                    ×
                  </button>
                </Badge>
              ))}
              <Select
                ariaLabel={`Add department to ${type}`}
                placeholder="Add department…"
                value=""
                options={active
                  .filter((d) => !ids.includes(d.id))
                  .map((d) => ({ value: d.id, label: d.name }))}
                onChange={(id) => setIds([...ids, id])}
              />
              <Button size="sm" onClick={() => setIds(active.map((d) => d.id))}>
                All
              </Button>
              <Button size="sm" disabled={ids.length === 0} onClick={() => setIds([])}>
                Clear
              </Button>
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
