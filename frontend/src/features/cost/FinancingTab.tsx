import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Badge,
  Banner,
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
  ViewSwitcher,
} from '../../components/ui';
import { apiClient } from '../../lib/api/client';
import {
  errorText,
  money,
  v04,
  type CostDate,
  type CostRequirement,
  type CostScope,
  type CostSource,
  type CostState,
  type CostTargets,
} from '../../lib/api/v04';
import { useT } from '../../lib/i18n';
import { useEntitiesStore } from '../entities/entitiesStore';
import { AlertIcon } from './CostControls';
import { addMonths } from './costModel';
import { FinancingCalendar } from './FinancingCalendar';
import { FinancingSpending } from './FinancingSpending';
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
const STATE_BADGE: Record<
  CostState,
  { tone: 'success' | 'danger' | 'warning' | 'neutral'; text: string }
> = {
  done: { tone: 'success', text: 'Done' },
  pending: { tone: 'danger', text: 'Pending' },
  blocked: { tone: 'warning', text: 'Blocked by another task' },
  none: { tone: 'neutral', text: 'No task' },
};
const EMPTY_TARGETS: CostTargets = { departments: [], entities: [], tasks: [], users: [] };
const NEW_ENTITY = '__new_entity__';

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
  marked,
  disabled,
  onChange,
  onRemove,
}: {
  value: CostDate;
  targets: CostTargets;
  all: ReadonlyArray<CostDate>;
  marked: boolean;
  disabled: boolean;
  onChange: (d: CostDate) => void;
  onRemove: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (marked) ref.current?.scrollIntoView({ block: 'center' });
  }, [marked]);
  const others = all.flatMap((d) => d.requirements).filter((r) => r.id);
  // Requirements are always tasks.
  const taskOptions = targets.tasks.map((x) => ({
    value: x.id,
    label: x.status ? `${x.name} (${STATUS_LABEL[x.status] ?? x.status})` : x.name,
  }));
  return (
    <div ref={ref} className="org-xbox" data-marked={marked ? 'true' : undefined}>
      <div className="org-xpage__bar">
        <TextField
          aria-label="Date name"
          placeholder="What happens on this date"
          disabled={disabled}
          value={value.label}
          onChange={(e) => onChange({ ...value, label: e.target.value })}
        />
        {value.state && (
          <Badge tone={STATE_BADGE[value.state].tone}>{STATE_BADGE[value.state].text}</Badge>
        )}
        <span className="org-xpage__grow" />
        <Button size="sm" disabled={disabled} onClick={onRemove}>
          Remove date
        </Button>
      </div>
      <div className="org-xpage__bar">
        <Text>From</Text>
        <DatePicker
          ariaLabel="Window start"
          value={value.start}
          disabled={disabled}
          onChange={(start) => onChange({ ...value, start })}
        />
        <Text>Deadline</Text>
        <DatePicker
          ariaLabel="Deadline"
          value={value.date}
          disabled={disabled}
          onChange={(date) => date && onChange({ ...value, date })}
        />
        <AlertIcon alert={value.alert} />
      </div>
      {value.requirements.map((r, i) => {
        const set = (patch: Partial<CostRequirement>) =>
          onChange({
            ...value,
            requirements: value.requirements.map((x, n) => (n === i ? { ...x, ...patch } : x)),
          });
        return (
          <div key={i} className="org-xpage__bar">
            <Select
              ariaLabel="Required task"
              disabled={disabled}
              placeholder={
                r.kind === 'task'
                  ? 'Choose a task…'
                  : `Old link: ${r.target_name ?? r.kind} (pick a task)`
              }
              value={r.kind === 'task' ? r.target_id : ''}
              options={taskOptions}
              onChange={(v) => set({ kind: 'task', target_id: v })}
            />
            <Select
              ariaLabel="Required status"
              disabled={disabled}
              value={r.status}
              options={STATUS.map((s) => ({ value: s, label: STATUS_LABEL[s] ?? s }))}
              onChange={(status) => set({ status })}
            />
            <Select
              ariaLabel="Depends on"
              disabled={disabled}
              value={r.depends_on ?? ''}
              options={[
                { value: '', label: 'No dependency' },
                ...others
                  .filter((o) => o.id !== r.id)
                  .map((o) => ({ value: o.id ?? '', label: `After ${o.target_name ?? o.kind}` })),
              ]}
              onChange={(v) => set({ depends_on: v || null })}
            />
            {r.state && <Badge tone={STATE_BADGE[r.state].tone}>{STATE_BADGE[r.state].text}</Badge>}
            <Button
              size="sm"
              disabled={disabled}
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
        disabled={disabled || !targets.tasks.length}
        title={targets.tasks.length ? undefined : 'This project has no tasks yet'}
        onClick={() => {
          const first = targets.tasks[0];
          if (!first) return;
          onChange({
            ...value,
            requirements: [
              ...value.requirements,
              { kind: 'task', target_id: first.id, status: 'APP', depends_on: null },
            ],
          });
        }}
      >
        Add required task
      </Button>
    </div>
  );
}

/** "Linked to": entities only, with a quick way to create a new one. */
function EntityLinks({
  scope,
  targets,
  value,
  disabled,
  onChange,
}: {
  scope: CostScope;
  targets: CostTargets;
  value: Draft['bindings'];
  disabled: boolean;
  onChange: (next: Draft['bindings']) => void;
}) {
  const queryClient = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const label = (id: string) => targets.entities.find((e) => e.id === id)?.name ?? '(restricted)';
  const create = async () => {
    try {
      const made = await apiClient.createEntity(
        { name: name.trim(), parent_rel_path: '' },
        scope.project_uuid,
      );
      await queryClient.invalidateQueries({ queryKey: ['cost', 'targets', scope.project_uuid] });
      onChange([...value, { kind: 'entity', id: made.id }]);
      setCreating(false);
      setName('');
      setError(null);
    } catch (e) {
      setError(errorText(e));
    }
  };
  return (
    <div className="org-xpage">
      <div className="org-xpage__bar">
        {value.map((b) => (
          <Button
            key={b.id}
            size="sm"
            disabled={disabled}
            title="Remove link"
            onClick={() => onChange(value.filter((x) => x !== b))}
          >
            {label(b.id)} ×
          </Button>
        ))}
        <Select
          ariaLabel="Link an entity"
          placeholder="Link an entity…"
          disabled={disabled}
          value=""
          options={[
            ...targets.entities
              .filter((e) => !value.some((b) => b.id === e.id))
              .map((e) => ({ value: e.id, label: e.name })),
            { value: NEW_ENTITY, label: 'New entity…' },
          ]}
          onChange={(v) => {
            if (v === NEW_ENTITY) setCreating(true);
            else onChange([...value, { kind: 'entity', id: v }]);
          }}
        />
      </div>
      {creating && (
        <div className="org-xpage__bar">
          <TextField
            aria-label="New entity name"
            placeholder="Name of the new entity"
            autoFocus
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && name.trim()) void create();
            }}
          />
          <Button size="sm" variant="primary" disabled={!name.trim()} onClick={() => void create()}>
            Create and link
          </Button>
          <Button size="sm" onClick={() => setCreating(false)}>
            Cancel
          </Button>
          <Text size="sm" variant="muted">
            Created in 01_Production of {scope.project_title}.
          </Text>
        </div>
      )}
      {error && <Banner severity="danger">{error}</Banner>}
    </div>
  );
}

function SourceDrawer({
  scope,
  source,
  markedDate,
  run,
  onClose,
}: {
  scope: CostScope;
  source: CostSource | null;
  markedDate?: string | null;
  run: Run;
  onClose: () => void;
}) {
  const { data: targets = EMPTY_TARGETS } = useQuery({
    queryKey: ['cost', 'targets', scope.project_uuid, scope.studio_id],
    queryFn: () => v04.costTargets(scope.project_uuid, scope.studio_id),
  });
  const start = source ?? NEW;
  const dropped = start.bindings.filter((b) => b.kind !== 'entity').length;
  const [d, setD] = useState<Draft>({
    ...start,
    bindings: start.bindings.filter((b) => b.kind === 'entity'),
  });
  const [confirm, setConfirm] = useState(false);
  const ro = !scope.can_write;
  const num = (
    key: 'expected' | 'granted' | 'incentive_base' | 'incentive_claimed',
    label: string,
  ) => (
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
          <EntityLinks
            scope={scope}
            targets={targets}
            value={d.bindings}
            disabled={ro}
            onChange={(bindings) => setD({ ...d, bindings })}
          />
        </div>
        {dropped > 0 && (
          <Banner severity="info">
            {dropped === 1 ? 'One link' : `${dropped} links`} to a task, department or person will
            be removed when you save: Linked to only takes entities.
          </Banner>
        )}
        <Text variant="accent">Important dates</Text>
        <Text size="sm" variant="muted">
          Each date can require tasks to reach a status. On the calendar it is green when they are
          done, red while pending, orange when blocked by another task, grey with no task.
        </Text>
        {d.dates.map((x, i) => (
          <DateEditor
            key={x.id ?? i}
            value={x}
            targets={targets}
            all={d.dates}
            marked={Boolean(markedDate && x.id === markedDate)}
            disabled={ro}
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

/** A bar being dragged: shown at its new place until the drop. */
interface Moving {
  id: string;
  kind: 'move' | 'start' | 'end';
  months: number;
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
  const [moving, setMoving] = useState<Moving | null>(null);
  const dates = sources.flatMap((s) => s.dates.flatMap((d) => [d.start ?? d.date, d.date]));
  if (!dates.length) return <Text variant="muted">No important dates yet.</Text>;
  const shift = (bar: { id: string; start: string; end: string }) => {
    if (!moving || moving.id !== bar.id || !moving.months) return bar;
    const start = moving.kind === 'end' ? bar.start : addMonths(bar.start, moving.months);
    const end = moving.kind === 'start' ? bar.end : addMonths(bar.end, moving.months);
    return end >= start ? { ...bar, start, end } : bar;
  };
  const rows = sources
    .filter((s) => s.dates.length)
    .map((s) => ({
      id: s.id,
      label: `${prefix}${s.name}`,
      bars: s.dates.map((d): GanttBar => {
        const placed = shift({ id: d.id ?? '', start: d.start ?? d.date, end: d.date });
        return {
          id: d.id ?? '',
          label: d.label || d.date,
          start: placed.start,
          end: placed.end,
          marker: !d.start,
          tone: s.origin,
          alert: d.alert,
          title: `${d.label} ${d.start ?? ''} → ${d.date}${d.alert ? ` (${d.alert} alert)` : ''}`,
          draggable: canDrag,
        };
      }),
    }));
  return (
    <MonthGantt
      rows={rows}
      months={paddedMonths(dates)}
      onDrag={(bar, kind, n, done) => {
        if (!done) {
          // Live: the bar follows the pointer while it is dragged.
          setMoving({ id: bar.id, kind, months: n });
          return;
        }
        setMoving(null);
        if (!n) return;
        const s = sources.find((x) => x.dates.some((d) => d.id === bar.id));
        const d = s?.dates.find((x) => x.id === bar.id);
        if (!s || !d) return;
        const first = d.start ?? d.date;
        const start = kind === 'end' ? first : addMonths(first, n);
        const end = kind === 'start' ? d.date : addMonths(d.date, n);
        if (end >= start) onMove?.(s, bar.id, start, d.start ? end : null);
      }}
    />
  );
}

const PLAN_VIEW = 'organum.financing.view';

export function FinancingTab({ scope, run }: { scope: CostScope; run: Run }) {
  const t = useT();
  const navigate = useNavigate();
  const setSelectedEntity = useEntitiesStore((s) => s.setSelectedEntity);
  const { project_uuid: p, studio_id: s } = scope;
  const { data } = useQuery({
    queryKey: ['cost', 'financing', p, s],
    queryFn: () => v04.financing(p, s),
  });
  const [editing, setEditing] = useState<{ source: CostSource | 'new'; date?: string } | null>(
    null,
  );
  const [budget, setBudget] = useState<number | null>(null);
  const [view, setView] = useState<string>(() => {
    try {
      return localStorage.getItem(PLAN_VIEW) ?? 'calendar';
    } catch {
      return 'calendar';
    }
  });
  if (!data) return null;
  const totals = data.totals;
  const move = (src: CostSource, id: string, start: string, end: string | null) =>
    void run(() => v04.moveDate(p, s, src.id, id, { rev: src.rev, start, end }));
  return (
    <>
      <div className="org-xpage__bar">
        <Text>{t('Total budget')}</Text>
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
        <Button
          variant="primary"
          disabled={!scope.can_write}
          onClick={() => setEditing({ source: 'new' })}
        >
          {t('Add source')}
        </Button>
      </div>
      <table className="org-xmatrix">
        <thead>
          <tr>
            {[
              'Name',
              'Origin',
              'Expected',
              'Granted',
              'Difference',
              'Next date',
              'Alert',
              'File',
              'Incentive',
              'Left to claim',
            ].map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.sources.map((x) => {
            const entity = x.bindings.find((b) => b.kind === 'entity');
            return (
              <tr key={x.id}>
                <td>
                  <Button size="sm" onClick={() => setEditing({ source: x })}>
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
        <span>Expected {money(totals.expected ?? 0)}</span>
        <span>Granted {money(totals.granted ?? 0)}</span>
        <span>Difference {money(totals.difference ?? 0)}</span>
        <span>
          Public {totals.pct_public ?? 0}% / Private {totals.pct_private ?? 0}%
        </span>
        <span>Incentives left to claim {totals.pct_incentive_left ?? 0}%</span>
      </div>
      <FinancingSpending scope={scope} data={data} run={run} />
      <div className="org-xpage__bar">
        <Text variant="accent">{t('Financing plan')}</Text>
        <ViewSwitcher
          ariaLabel="Financing plan view"
          items={[
            { id: 'calendar', label: t('Calendar') },
            { id: 'gantt', label: t('Gantt') },
          ]}
          activeId={view}
          onChange={(id) => {
            setView(id);
            try {
              localStorage.setItem(PLAN_VIEW, id);
            } catch {
              /* private mode */
            }
          }}
        />
      </div>
      {view === 'gantt' ? (
        <FinancingGantt sources={data.sources} canDrag={scope.can_drag} onMove={move} />
      ) : (
        <FinancingCalendar
          sources={data.sources}
          canDrag={scope.can_drag}
          onOpen={(source, date) => setEditing({ source, date })}
          onMove={move}
        />
      )}
      {editing && (
        <SourceDrawer
          scope={scope}
          source={editing.source === 'new' ? null : editing.source}
          markedDate={editing.date}
          run={run}
          onClose={() => setEditing(null)}
        />
      )}
    </>
  );
}
