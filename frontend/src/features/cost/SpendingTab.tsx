import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  DataGrid,
  DatePicker,
  Dialog,
  NumberField,
  Select,
  Text,
  TextArea,
  TextField,
  type DataGridColumn,
} from '../../components/ui';
import {
  errorText,
  money,
  v04,
  type Attachment,
  type CostItem,
  type CostItemIn,
  type CostScope,
  type CostType,
} from '../../lib/api/v04';
import { MultiSelect } from './CostControls';
import { emptyItem, filterItems, toInput, TYPE_LABEL } from './costModel';
import type { Run } from './FinancingTab';
import { ImportDialog } from './ImportDialog';

const today = () => new Date().toISOString().slice(0, 10);

function TagInput({
  value,
  options,
  disabled,
  onChange,
}: {
  value: string[];
  options: string[];
  disabled: boolean;
  onChange: (tags: string[]) => void;
}) {
  const [text, setText] = useState('');
  const add = () => {
    const t = text.trim();
    if (t && !value.includes(t)) onChange([...value, t]);
    setText('');
  };
  return (
    <div className="org-xpage__bar">
      {value.map((t) => (
        <Button
          key={t}
          size="sm"
          disabled={disabled}
          title="Remove tag"
          onClick={() => onChange(value.filter((x) => x !== t))}
        >
          {t} ×
        </Button>
      ))}
      <TextField
        aria-label="Add tag"
        placeholder="Add tag"
        list="org-cost-tags"
        disabled={disabled}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={add}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ',') {
            e.preventDefault();
            add();
          }
        }}
      />
      <datalist id="org-cost-tags">
        {options.map((t) => (
          <option key={t} value={t} />
        ))}
      </datalist>
    </div>
  );
}

function Files({
  scope,
  itemId,
  eventuality,
  files,
  run,
}: {
  scope: CostScope;
  itemId: string;
  eventuality?: string;
  files: Attachment[];
  run: Run;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const { project_uuid: p, studio_id: s } = scope;
  return (
    <div className="org-xpage__bar">
      {files.map((f) => (
        <span key={f.id} className="org-xpage__bar">
          <a href={v04.attachmentUrl(p, s, f.id)} target="_blank" rel="noreferrer">
            {f.name}
          </a>
          {scope.can_write && (
            <Button
              size="sm"
              aria-label={`Remove ${f.name}`}
              onClick={() => void run(() => v04.deleteAttachment(p, s, f.id))}
            >
              ×
            </Button>
          )}
        </span>
      ))}
      <Button size="sm" disabled={!scope.can_write} onClick={() => ref.current?.click()}>
        Attach PDF/PNG…
      </Button>
      <input
        ref={ref}
        className="org-xfile-input"
        type="file"
        tabIndex={-1}
        aria-label="Attachment"
        accept="application/pdf,image/png"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void run(() => v04.addAttachment(p, s, itemId, file, eventuality));
        }}
      />
    </div>
  );
}

function CostDrawer({
  scope,
  item,
  tags,
  run,
  onClose,
}: {
  scope: CostScope;
  item: CostItem | null;
  tags: string[];
  run: Run;
  onClose: () => void;
}) {
  const [d, setD] = useState<CostItemIn>(item ? toInput(item) : emptyItem(today()));
  const [preview, setPreview] = useState<{ base: number; projected: number } | null>(null);
  const [invalid, setInvalid] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const ro = !scope.can_write;
  const { project_uuid: p, studio_id: s } = scope;
  const targets = useQuery({
    queryKey: ['cost', 'targets', p, s],
    queryFn: () => v04.costTargets(p, s),
  }).data;

  // Adding a file bumps nothing, but another save does: keep the revision in step.
  const rev = item?.rev;
  useEffect(() => setD((x) => ({ ...x, rev })), [rev]);

  // "New total" comes from the server, so it can never disagree with the grid.
  useEffect(() => {
    let stale = false;
    const id = window.setTimeout(() => {
      v04
        .previewItem({ ...d, name: d.name || 'x' })
        .then((r) => {
          if (stale) return;
          setPreview(r);
          setInvalid(null);
        })
        .catch((e: unknown) => {
          if (stale) return;
          setPreview(null);
          setInvalid(errorText(e));
        });
    }, 200);
    return () => {
      stale = true;
      window.clearTimeout(id);
    };
  }, [d]);

  const setType = (type: CostType) =>
    setD({ ...d, type, end: type === 'one_time' ? null : (d.end ?? d.start) });
  const changed = preview && item && preview.projected !== item.projected;
  return (
    <Dialog
      open
      wide
      onOpenChange={(o) => !o && onClose()}
      title={item ? item.name : 'New cost'}
      footer={
        <>
          {item && !ro && (
            <Button variant="danger" onClick={() => setConfirm(true)}>
              Delete
            </Button>
          )}
          <Button
            variant="primary"
            disabled={ro || !d.name.trim() || invalid !== null}
            onClick={() =>
              void run(() => v04.saveItem(p, s, item?.id ?? null, d)).then((ok) => ok && onClose())
            }
          >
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
          <Text>Type</Text>
          <Select
            ariaLabel="Type"
            disabled={ro}
            value={d.type}
            options={Object.entries(TYPE_LABEL).map(([value, label]) => ({ value, label }))}
            onChange={(v) => setType(v as CostType)}
          />
          <Text>{d.type === 'one_time' ? 'Date' : 'Start'}</Text>
          <DatePicker
            ariaLabel="Start"
            value={d.start}
            disabled={ro}
            onChange={(start) => start && setD({ ...d, start })}
          />
          {d.type !== 'one_time' && (
            <>
              <Text>End</Text>
              <DatePicker
                ariaLabel="End"
                value={d.end}
                disabled={ro}
                onChange={(end) => end && setD({ ...d, end })}
              />
            </>
          )}
          {d.type === 'periodical' ? (
            <>
              <Text>Cost per month</Text>
              <NumberField
                ariaLabel="Cost per month"
                precision={2}
                disabled={ro}
                value={d.monthly}
                onChange={(monthly) => setD({ ...d, monthly })}
              />
            </>
          ) : (
            <>
              <Text>{d.type === 'limited' ? 'Total amount' : 'Amount'}</Text>
              <NumberField
                ariaLabel="Amount"
                precision={2}
                disabled={ro}
                value={d.amount}
                onChange={(amount) => setD({ ...d, amount })}
              />
            </>
          )}
          <Text>Tags</Text>
          <TagInput
            value={d.tags}
            options={tags}
            disabled={ro}
            onChange={(t) => setD({ ...d, tags: t })}
          />
          <Text>Task</Text>
          <Select
            ariaLabel="Linked task"
            disabled={ro}
            value={d.task_id ?? ''}
            options={[
              { value: '', label: 'None' },
              ...(targets?.tasks ?? []).map((t) => ({ value: t.id, label: t.name })),
            ]}
            onChange={(v) => setD({ ...d, task_id: v || null })}
          />
          <Text>Entities</Text>
          <MultiSelect
            label="Entities"
            options={(targets?.entities ?? []).map((e) => ({ value: e.id, label: e.name }))}
            value={d.entities}
            onChange={(entities) => !ro && setD({ ...d, entities })}
          />
          <Text>Description</Text>
          <TextArea
            aria-label="Description"
            disabled={ro}
            value={d.description}
            onChange={(e) => setD({ ...d, description: e.target.value })}
          />
        </div>
        <Checkbox
          label="Paid"
          disabled={ro}
          checked={d.paid}
          onChange={(paid) => setD({ ...d, paid })}
        />
        <div className="org-cost-totals">
          <span>Projected total {item ? money(item.projected) : '—'}</span>
          {(changed || !item) && preview && <strong>New total {money(preview.projected)}</strong>}
          {invalid && <Text variant="danger">{invalid}</Text>}
        </div>
        {item && <Files scope={scope} itemId={item.id} files={item.attachments} run={run} />}
        <Text variant="accent">Eventualities</Text>
        {d.eventualities.map((e, i) => {
          const set = (patch: Partial<typeof e>) =>
            setD({
              ...d,
              eventualities: d.eventualities.map((x, n) => (n === i ? { ...x, ...patch } : x)),
            });
          const saved = item?.eventualities.find((x) => x.id === e.id);
          return (
            <div key={e.id ?? i} className="org-xbox">
              <div className="org-xpage__bar">
                <NumberField
                  ariaLabel="Add or deduct"
                  precision={2}
                  disabled={ro}
                  value={e.delta}
                  onChange={(delta) => set({ delta })}
                />
                <DatePicker
                  ariaLabel="Date"
                  value={e.date}
                  disabled={ro}
                  onChange={(date) => set({ date })}
                />
                <TextField
                  aria-label="Reason"
                  placeholder="Reason"
                  disabled={ro}
                  value={e.reason}
                  onChange={(ev) => set({ reason: ev.target.value })}
                />
                <Button
                  size="sm"
                  disabled={ro}
                  onClick={() =>
                    setD({ ...d, eventualities: d.eventualities.filter((_, n) => n !== i) })
                  }
                >
                  Remove
                </Button>
              </div>
              {item && saved?.id && (
                <Files
                  scope={scope}
                  itemId={item.id}
                  eventuality={saved.id}
                  files={saved.attachments ?? []}
                  run={run}
                />
              )}
            </div>
          );
        })}
        <Button
          size="sm"
          disabled={ro}
          onClick={() =>
            setD({
              ...d,
              eventualities: [...d.eventualities, { delta: 0, date: null, reason: '' }],
            })
          }
        >
          Add eventuality
        </Button>
      </div>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Delete cost"
        onConfirm={async () => {
          if (item && (await run(() => v04.deleteItem(p, s, item.id)))) onClose();
        }}
      >
        Delete {item?.name}? Saved versions keep it.
      </ConfirmDialog>
    </Dialog>
  );
}

/** Cell edits that a spreadsheet-style paste can make. */
export function applyCell(i: CostItemIn, key: string, raw: unknown): CostItemIn | string {
  const text = String(raw ?? '').trim();
  switch (key) {
    case 'name':
      return text ? { ...i, name: text } : 'The name cannot be empty';
    case 'start':
    case 'end':
      if (key === 'end' && i.type === 'one_time') return 'One-time costs have no end date';
      return /^\d{4}-\d{2}-\d{2}$/.test(text) ? { ...i, [key]: text } : 'Use YYYY-MM-DD';
    case 'tags':
      return {
        ...i,
        tags: text
          .split(/[,;]/)
          .map((t) => t.trim())
          .filter(Boolean),
      };
    case 'base':
    case 'monthly': {
      const n = Number(
        text
          .replace(/\s/g, '')
          .replace(/,(?=\d{1,2}$)/, '.')
          .replace(/,/g, ''),
      );
      if (!text || Number.isNaN(n)) return 'Not a number';
      const periodical = i.type === 'periodical';
      if (periodical !== (key === 'monthly')) return 'Not editable for this type of cost';
      return periodical ? { ...i, monthly: n } : { ...i, amount: n };
    }
    default:
      return 'This column cannot be edited';
  }
}

export function SpendingTab({ scope, run }: { scope: CostScope; run: Run }) {
  const { project_uuid: p, studio_id: s } = scope;
  const [all, setAll] = useState(false);
  const [tags, setTags] = useState<string[]>([]);
  const [from, setFrom] = useState<string | null>(null);
  const [to, setTo] = useState<string | null>(null);
  const [openId, setOpenId] = useState<string | 'new' | null>(null);
  const [importing, setImporting] = useState(false);
  const { data: items = [] } = useQuery({
    queryKey: ['cost', 'items', p, s, all],
    queryFn: () => v04.costItems(p, s, all),
  });
  const { data: tagList = [] } = useQuery({
    queryKey: ['cost', 'tags'],
    queryFn: () => v04.costTags(),
  });
  const targets = useQuery({
    queryKey: ['cost', 'targets', p, s],
    queryFn: () => v04.costTargets(p, s),
  }).data;
  const entityName = useMemo(
    () => new Map((targets?.entities ?? []).map((e) => [e.id, e.name])),
    [targets],
  );
  const shown = useMemo(
    () => filterItems(items, tags, from ?? '', to ?? ''),
    [items, tags, from, to],
  );
  const total = shown.reduce((n, i) => n + Math.round(i.projected * 100), 0) / 100;
  const paid = shown.reduce((n, i) => n + (i.paid ? Math.round(i.projected * 100) : 0), 0) / 100;
  const editable = (i: CostItem) => scope.can_write && i.studio_id === s;

  const columns: DataGridColumn[] = [
    {
      key: 'paid',
      header: 'Paid',
      width: 60,
      renderCell: (v, row) => {
        const i = row as unknown as CostItem;
        return (
          <Checkbox
            ariaLabel={`${i.name} paid`}
            checked={Boolean(v)}
            disabled={!editable(i)}
            onChange={(on) => void run(() => v04.setPaid(p, s, i.id, i.rev, on))}
          />
        );
      },
      toText: (v) => (v ? 'Yes' : 'No'),
    },
    { key: 'name', header: 'Name', width: 240, editable: scope.can_write },
    { key: 'start', header: 'Start date', width: 110, editable: scope.can_write },
    {
      key: 'tags',
      header: 'Tags',
      width: 200,
      editable: scope.can_write,
      toText: (v) => (v as string[]).join(', '),
      renderCell: (v) => (v as string[]).join(', '),
    },
    {
      key: 'base',
      header: 'Amount',
      numeric: true,
      width: 120,
      editable: scope.can_write,
      renderCell: (v) => money(v as number),
      toText: (v) => String(v),
    },
    {
      key: 'entities',
      header: 'Entities',
      width: 200,
      renderCell: (v) =>
        ((v as string[] | undefined) ?? []).map((e) => entityName.get(e) ?? '…').join(', '),
      toText: (v) =>
        ((v as string[] | undefined) ?? []).map((e) => entityName.get(e) ?? e).join(', '),
    },
    {
      key: 'type',
      header: 'Type',
      width: 110,
      renderCell: (v) => TYPE_LABEL[v as CostType],
      toText: (v) => TYPE_LABEL[v as CostType],
    },
    {
      key: 'end',
      header: 'End date',
      width: 110,
      editable: scope.can_write,
      toText: (v) => String(v ?? ''),
    },
    {
      key: 'monthly',
      header: 'Monthly cost',
      numeric: true,
      width: 120,
      editable: scope.can_write,
      renderCell: (v) => (v ? money(v as number) : ''),
      toText: (v) => String(v),
    },
    {
      key: 'projected',
      header: 'Projected',
      numeric: true,
      width: 120,
      renderCell: (v) => money(v as number),
      toText: (v) => String(v),
    },
    {
      key: 'open',
      header: '',
      width: 70,
      renderCell: (_v, row) => {
        const i = row as unknown as CostItem;
        return (
          <Button size="sm" disabled={i.studio_id !== s} onClick={() => setOpenId(i.id)}>
            Open
          </Button>
        );
      },
      toText: () => '',
    },
  ];
  const opened = items.find((i) => i.id === openId) ?? null;
  return (
    <>
      <div className="org-xpage__bar">
        <MultiSelect
          label="Tags"
          options={tagList.map((t) => ({ value: t, label: t }))}
          value={tags}
          onChange={setTags}
        />
        <Text>From</Text>
        <DatePicker ariaLabel="From" value={from} onChange={setFrom} />
        <Text>To</Text>
        <DatePicker ariaLabel="To" value={to} onChange={setTo} />
        <Checkbox label="All my studios" checked={all} onChange={setAll} />
        <span className="org-xpage__grow" />
        <Button disabled={!scope.can_write} onClick={() => setImporting(true)}>
          Import…
        </Button>
        <Button variant="primary" disabled={!scope.can_write} onClick={() => setOpenId('new')}>
          Add cost
        </Button>
      </div>
      <div className="org-cost-grid">
        <DataGrid
          ariaLabel="Budget"
          columns={columns}
          rows={shown as unknown as Record<string, unknown>[]}
          getRowId={(r) => String(r.id)}
          editable={scope.can_write}
          enableLayoutTools
          initialViewState={{ columnVisibility: { type: false, end: false, monthly: false } }}
          onCellsChange={(changes) =>
            void run(async () => {
              // One save per row, so a pasted block is applied row by row.
              const byRow = new Map<string, CostItemIn>();
              for (const c of changes) {
                const item = items.find((i) => i.id === c.rowId);
                if (!item || !editable(item)) throw new Error('This row cannot be edited here');
                const next = applyCell(byRow.get(c.rowId) ?? toInput(item), c.colKey, c.value);
                if (typeof next === 'string') throw new Error(next);
                byRow.set(c.rowId, next);
              }
              for (const [id, body] of byRow) await v04.saveItem(p, s, id, body);
            })
          }
        />
      </div>
      <div className="org-cost-totals">
        <span>{shown.length} costs</span>
        <span>Paid {money(paid)}</span>
        <strong>Projected total {money(total)}</strong>
        {all && <Badge tone="neutral">All my studios</Badge>}
      </div>
      {openId && (openId === 'new' || opened) && (
        <CostDrawer
          key={openId}
          scope={scope}
          item={opened}
          tags={tagList}
          run={run}
          onClose={() => setOpenId(null)}
        />
      )}
      {importing && <ImportDialog scope={scope} run={run} onClose={() => setImporting(false)} />}
    </>
  );
}
