import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Badge,
  Button,
  ConfirmDialog,
  DatePicker,
  Dialog,
  Icon,
  NumberField,
  Select,
  Text,
  TextArea,
  TextField,
} from '../../components/ui';
import {
  money,
  v04,
  type CostDate,
  type CostScope,
  type CostSource,
  type CostTargets,
} from '../../lib/api/v04';
import { useEntitiesStore } from '../entities/entitiesStore';
import { AlertIcon } from './CostControls';
import { addMonths } from './costModel';
import { MonthGantt, paddedMonths, type GanttBar } from './MonthGantt';

export type Run = (job: () => Promise<unknown>) => Promise<boolean>;

const STATUS = ['APP', 'P_CLIENT', 'P_SUP', 'P_LEAD', 'IP', 'RDY'];
const STATUS_LABEL: Record<string, string> = {
  APP: 'Approved',
  P_CLIENT: 'Pending client',
  P_SUP: 'Pending supervisor',
  P_LEAD: 'Pending lead',
  IP: 'In progress',
  RDY: 'Ready',
};
const EMPTY_TARGETS: CostTargets = { departments: [], entities: [], tasks: [], users: [] };

type Draft = Omit<
  CostSource,
  'id' | 'rev' | 'difference' | 'incentive_amount' | 'pct_incentive_left' | 'next_date' | 'alert'
>;
const NEW: Draft = {
  name: '',
  origin: 'public',
  expected: 0,
  granted: 0,
  notes: '',
  incentive_base: 0,
  incentive_pct: 0,
  incentive_claimed: 0,
  bindings: [],
  dates: [],
};

function DateEditor({
  value,
  targets,
  all,
  onChange,
  onRemove,
}: {
  value: CostDate;
  targets: CostTargets;
  all: ReadonlyArray<CostDate>;
  onChange: (d: CostDate) => void;
  onRemove: () => void;
}) {
  const others = all.flatMap((d) => d.requirements).filter((r) => r.id);
  return (
    <div className="org-xbox">
      <div className="org-xpage__bar">
        <TextField
          aria-label="Date name"
          placeholder="What happens on this date"
          value={value.label}
          onChange={(e) => onChange({ ...value, label: e.target.value })}
        />
        <Button size="sm" onClick={onRemove}>
          Remove date
        </Button>
      </div>
      <div className="org-xpage__bar">
        <Text>From</Text>
        <DatePicker
          ariaLabel="Window start"
          value={value.start}
          onChange={(start) => onChange({ ...value, start })}
        />
        <Text>Deadline</Text>
        <DatePicker
          ariaLabel="Deadline"
          value={value.date}
          onChange={(date) => date && onChange({ ...value, date })}
        />
        <AlertIcon alert={value.alert} />
      </div>
      {value.requirements.map((r, i) => {
        const set = (patch: Partial<typeof r>) =>
          onChange({
            ...value,
            requirements: value.requirements.map((x, n) => (n === i ? { ...x, ...patch } : x)),
          });
        return (
          <div key={i} className="org-xpage__bar">
            <Select
              ariaLabel="Required item"
              value={`${r.kind}:${r.target_id}`}
              options={[
                ...targets.departments.map((d) => ({
                  value: `department:${d.id}`,
                  label: d.name,
                  group: 'Departments',
                })),
                ...targets.entities.map((d) => ({
                  value: `entity:${d.id}`,
                  label: d.name,
                  group: 'Products',
                })),
              ]}
              onChange={(v) => {
                const at = v.indexOf(':');
                set({
                  kind: v.slice(0, at) as 'department' | 'entity',
                  target_id: v.slice(at + 1),
                });
              }}
            />
            <Select
              ariaLabel="Required status"
              value={r.status}
              options={STATUS.map((s) => ({ value: s, label: STATUS_LABEL[s] ?? s }))}
              onChange={(status) => set({ status })}
            />
            <Select
              ariaLabel="Depends on"
              value={r.depends_on ?? ''}
              options={[
                { value: '', label: 'No dependency' },
                ...others
                  .filter((o) => o.id !== r.id)
                  .map((o) => ({ value: o.id ?? '', label: `After ${o.target_name ?? o.kind}` })),
              ]}
              onChange={(v) => set({ depends_on: v || null })}
            />
            {r.met !== undefined && (
              <Badge tone={r.met ? 'success' : 'warning'}>{r.met ? 'Met' : 'Not met'}</Badge>
            )}
            <Button
              size="sm"
              onClick={() =>
                onChange({ ...value, requirements: value.requirements.filter((_, n) => n !== i) })
              }
            >
              Remove
            </Button>
          </div>
        );
      })}
      <Button
        size="sm"
        disabled={!targets.departments.length && !targets.entities.length}
        onClick={() => {
          const first = targets.departments[0];
          const ent = targets.entities[0];
          onChange({
            ...value,
            requirements: [
              ...value.requirements,
              {
                kind: first ? 'department' : 'entity',
                target_id: first?.id ?? ent?.id ?? '',
                status: 'APP',
                depends_on: null,
              },
            ],
          });
        }}
      >
        Add requirement
      </Button>
    </div>
  );
}

function SourceDrawer({
  scope,
  source,
  run,
  onClose,
}: {
  scope: CostScope;
  source: CostSource | null;
  run: Run;
  onClose: () => void;
}) {
  const { data: targets = EMPTY_TARGETS } = useQuery({
    queryKey: ['cost', 'targets', scope.project_uuid, scope.studio_id],
    queryFn: () => v04.costTargets(scope.project_uuid, scope.studio_id),
  });
  const [d, setD] = useState<Draft>(source ?? NEW);
  const [confirm, setConfirm] = useState(false);
  const ro = !scope.can_write;
  const num = (key: 'expected' | 'granted' | 'incentive_base' | 'incentive_claimed', label: string) => (
    <>
      <Text>{label}</Text>
      <NumberField
        ariaLabel={label}
        value={d[key]}
        precision={2}
        disabled={ro}
        onChange={(v) => setD({ ...d, [key]: v })}
      />
    </>
  );
  const bindOptions = (
    [
      ['entity', targets.entities],
      ['task', targets.tasks],
      ['department', targets.departments],
      ['user', targets.users],
    ] as const
  ).flatMap(([kind, rows]) =>
    rows.map((r) => ({ value: `${kind}:${r.id}`, label: r.name, group: kind })),
  );
  const save = async () => {
    const body = {
      ...(source ? { rev: source.rev } : {}),
      name: d.name,
      origin: d.origin,
      expected: d.expected,
      granted: d.granted,
      notes: d.notes,
      incentive_base: d.incentive_base,
      incentive_pct: d.incentive_pct,
      incentive_claimed: d.incentive_claimed,
      bindings: d.bindings,
      dates: d.dates,
    };
    const ok = await run(() =>
      v04.saveSource(scope.project_uuid, scope.studio_id, source?.id ?? null, body),
    );
    if (ok) onClose();
  };
  return (
    <Dialog
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title={source ? source.name : 'New money source'}
      footer={
        <>
          {source && !ro && (
            <Button variant="danger" onClick={() => setConfirm(true)}>
              Delete
            </Button>
          )}
          <Button variant="primary" disabled={ro || !d.name.trim()} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="org-xpage">
        <div className="org-xform">
          <Text>Name</Text>
          <TextField
            aria-label="Name"
            disabled={ro}
            value={d.name}
            onChange={(e) => setD({ ...d, name: e.target.value })}
          />
          <Text>Origin</Text>
          <Select
            ariaLabel="Origin"
            disabled={ro}
            value={d.origin}
            options={[
              { value: 'public', label: 'Public' },
              { value: 'private', label: 'Private' },
            ]}
            onChange={(v) => setD({ ...d, origin: v as Draft['origin'] })}
          />
          {num('expected', 'Expected')}
          {num('granted', 'Granted')}
          {num('incentive_base', 'Incentive base')}
          <Text>Incentive %</Text>
          <NumberField
            ariaLabel="Incentive %"
            min={0}
            max={100}
            precision={2}
            disabled={ro}
            value={d.incentive_pct}
            onChange={(v) => setD({ ...d, incentive_pct: v })}
          />
          {num('incentive_claimed', 'Claimed')}
          <Text>Notes</Text>
          <TextArea
            aria-label="Notes"
            disabled={ro}
            value={d.notes}
            onChange={(e) => setD({ ...d, notes: e.target.value })}
          />
          <Text>Linked to</Text>
          <div className="org-xpage__bar">
            {d.bindings.map((b) => (
              <Button
                key={`${b.kind}${b.id}`}
                size="sm"
                disabled={ro}
                title="Remove link"
                onClick={() => setD({ ...d, bindings: d.bindings.filter((x) => x !== b) })}
              >
                {bindOptions.find((o) => o.value === `${b.kind}:${b.id}`)?.label ?? b.kind} ×
              </Button>
            ))}
            <Select
              ariaLabel="Add link"
              placeholder="Add link…"
              disabled={ro}
              value=""
              options={bindOptions}
              onChange={(v) => {
                const at = v.indexOf(':');
                const b = { kind: v.slice(0, at), id: v.slice(at + 1) } as Draft['bindings'][number];
                if (!d.bindings.some((x) => x.kind === b.kind && x.id === b.id)) {
                  setD({ ...d, bindings: [...d.bindings, b] });
                }
              }}
            />
          </div>
        </div>
        <Text variant="accent">Important dates</Text>
        {d.dates.map((x, i) => (
          <DateEditor
            key={x.id ?? i}
            value={x}
            targets={targets}
            all={d.dates}
            onChange={(n) => setD({ ...d, dates: d.dates.map((o, k) => (k === i ? n : o)) })}
            onRemove={() => setD({ ...d, dates: d.dates.filter((_, k) => k !== i) })}
          />
        ))}
        <Button
          size="sm"
          disabled={ro}
          onClick={() =>
            setD({
              ...d,
              dates: [
                ...d.dates,
                {
                  label: '',
                  start: null,
                  date: new Date().toISOString().slice(0, 10),
                  requirements: [],
                },
              ],
            })
          }
        >
          Add date
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete money source"
        onConfirm={async () => {
          if (!source) return;
          const ok = await run(() =>
            v04.deleteSource(scope.project_uuid, scope.studio_id, source.id),
          );
          if (ok) onClose();
        }}
      >
        Delete {source?.name}? Saved versions keep it.
      </ConfirmDialog>
    </Dialog>
  );
}

export function FinancingGantt({
  sources,
  canDrag,
  prefix = '',
  onMove,
}: {
  sources: ReadonlyArray<CostSource>;
  canDrag: boolean;
  prefix?: string;
  onMove?: (s: CostSource, dateId: string, start: string, end: string | null) => void;
}) {
  const dates = sources.flatMap((s) => s.dates.flatMap((d) => [d.start ?? d.date, d.date]));
  if (!dates.length) return <Text variant="muted">No important dates yet.</Text>;
  const rows = sources
    .filter((s) => s.dates.length)
    .map((s) => ({
      id: s.id,
      label: `${prefix}${s.name}`,
      bars: s.dates.map(
        (d): GanttBar => ({
          id: d.id ?? '',
          label: d.label || d.date,
          start: d.start ?? d.date,
          end: d.date,
          marker: !d.start,
          tone: s.origin,
          alert: d.alert,
          title: `${d.label} ${d.start ?? ''} → ${d.date}${d.alert ? ` (${d.alert} alert)` : ''}`,
          draggable: canDrag,
        }),
      ),
    }));
  return (
    <MonthGantt
      rows={rows}
      months={paddedMonths(dates)}
      onDrag={(bar, kind, n, done) => {
        if (!done || !n) return;
        const s = sources.find((x) => x.dates.some((d) => d.id === bar.id));
        if (!s) return;
        const start = kind === 'end' ? bar.start : addMonths(bar.start, n);
        const end = kind === 'start' ? bar.end : addMonths(bar.end, n);
        if (end >= start) onMove?.(s, bar.id, start, bar.marker ? null : end);
      }}
    />
  );
}

export function FinancingTab({ scope, run }: { scope: CostScope; run: Run }) {
  const navigate = useNavigate();
  const setSelectedEntity = useEntitiesStore((s) => s.setSelectedEntity);
  const { project_uuid: p, studio_id: s } = scope;
  const { data } = useQuery({
    queryKey: ['cost', 'financing', p, s],
    queryFn: () => v04.financing(p, s),
  });
  const [editing, setEditing] = useState<CostSource | 'new' | null>(null);
  const [budget, setBudget] = useState<number | null>(null);
  if (!data) return null;
  const t = data.totals;
  return (
    <>
      <div className="org-xpage__bar">
        <Text>Total budget</Text>
        <NumberField
          ariaLabel="Total budget"
          precision={2}
          disabled={!scope.can_write}
          value={budget ?? data.total_budget}
          onChange={setBudget}
        />
        {budget !== null && budget !== data.total_budget && (
          <Button
            size="sm"
            variant="primary"
            onClick={() => void run(() => v04.putBudget(p, s, budget)).then(() => setBudget(null))}
          >
            Save budget
          </Button>
        )}
        <span className="org-xpage__grow" />
        <Button variant="primary" disabled={!scope.can_write} onClick={() => setEditing('new')}>
          Add source
        </Button>
      </div>
      <table className="org-xmatrix">
        <thead>
          <tr>
            {['Name', 'Origin', 'Expected', 'Granted', 'Difference', 'Next date', 'Alert', 'File', 'Incentive', 'Left to claim'].map(
              (h) => (
                <th key={h}>{h}</th>
              ),
            )}
          </tr>
        </thead>
        <tbody>
          {data.sources.map((x) => {
            const entity = x.bindings.find((b) => b.kind === 'entity');
            return (
              <tr key={x.id}>
                <td>
                  <Button size="sm" onClick={() => setEditing(x)}>
                    {x.name}
                  </Button>
                </td>
                <td>{x.origin === 'public' ? 'Public' : 'Private'}</td>
                <td data-num="true">{money(x.expected)}</td>
                <td data-num="true">{money(x.granted)}</td>
                <td data-num="true">{money(x.difference)}</td>
                <td>{x.next_date ?? '—'}</td>
                <td>
                  <AlertIcon alert={x.alert} />
                </td>
                <td>
                  {entity && (
                    <Button
                      size="sm"
                      variant="icon"
                      aria-label={`Open the file of ${x.name}`}
                      onClick={() => {
                        setSelectedEntity(entity.id);
                        navigate('/entities');
                      }}
                    >
                      <Icon name="file" size="sm" />
                    </Button>
                  )}
                </td>
                <td data-num="true">
                  {money(x.incentive_amount)} ({x.incentive_pct}%)
                </td>
                <td data-num="true">{x.pct_incentive_left}%</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="org-cost-totals">
        <span>Expected {money(t.expected ?? 0)}</span>
        <span>Granted {money(t.granted ?? 0)}</span>
        <span>Difference {money(t.difference ?? 0)}</span>
        <span>
          Public {t.pct_public ?? 0}% / Private {t.pct_private ?? 0}%
        </span>
        <span>Incentives left to claim {t.pct_incentive_left ?? 0}%</span>
      </div>
      <Text variant="accent">Financing plan</Text>
      <FinancingGantt
        sources={data.sources}
        canDrag={scope.can_drag}
        onMove={(src, id, start, end) =>
          void run(() => v04.moveDate(p, s, src.id, id, { rev: src.rev, start, end }))
        }
      />
      {editing && (
        <SourceDrawer
          scope={scope}
          source={editing === 'new' ? null : editing}
          run={run}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
