import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Text } from '../../components/ui';
import { money, v04, type CostItem, type CostScope } from '../../lib/api/v04';
import { MultiSelect } from './CostControls';
import { dragItem, totals } from './costModel';
import type { Run } from './FinancingTab';
import { MonthGantt, paddedMonths, type GanttBar } from './MonthGantt';

const EMPTY: CostItem[] = [];

export function CashflowTab({ scope, run }: { scope: CostScope; run: Run }) {
  const { project_uuid: p, studio_id: s } = scope;
  const [tags, setTags] = useState<string[]>([]);
  const [draft, setDraft] = useState<CostItem | null>(null);
  const { data } = useQuery({
    queryKey: ['cost', 'cashflow', p, s, tags],
    queryFn: () => v04.cashflow(p, s, tags),
  });
  const { data: tagList = [] } = useQuery({ queryKey: ['cost', 'tags'], queryFn: () => v04.costTags() });
  const saved = data?.items ?? EMPTY;
  const items = useMemo(
    () => saved.map((i) => (draft && i.id === draft.id ? draft : i)),
    [saved, draft],
  );
  const months = paddedMonths([
    ...items.flatMap((i) => [i.start, i.end ?? i.start]),
    ...(data?.dates ?? []).map((d) => d.date),
  ]);
  const flow = totals(items);
  const value = (list: number[], m: string) => list[flow.months.indexOf(m)];

  const rows = [
    ...items.map((i) => ({
      id: i.id,
      label: i.name,
      bars: [
        {
          id: i.id,
          label: `${i.name} ${money(i.type === 'periodical' ? i.monthly : i.amount)}${i.type === 'periodical' ? '/month' : ''}`,
          start: i.start,
          end: i.end ?? i.start,
          marker: i.type === 'one_time',
          tone: i.type,
          draggable: scope.can_drag,
        } satisfies GanttBar,
      ],
    })),
    ...(data?.dates ?? []).map((d, n) => ({
      id: `date-${n}`,
      label: `◆ ${d.source}`,
      bars: [
        {
          id: `date-${n}`,
          label: d.label || d.date,
          start: d.date,
          end: d.date,
          marker: true,
          tone: 'date',
          alert: d.alert,
          draggable: false,
        } satisfies GanttBar,
      ],
    })),
  ];
  return (
    <>
      <div className="org-xpage__bar">
        <MultiSelect
          label="Tags"
          options={tagList.map((t) => ({ value: t, label: t }))}
          value={tags}
          onChange={setTags}
        />
        <Text variant="muted">
          {scope.can_drag
            ? 'Drag bars or use the arrow keys (Shift resizes).'
            : 'You do not have enough power to move dates.'}
        </Text>
      </div>
      <MonthGantt
        rows={rows}
        months={months}
        footer={[
          {
            label: 'Spent in the period',
            values: months.map((m) => {
              const v = value(flow.spent, m);
              return v ? money(v) : '';
            }),
          },
          {
            label: 'Cumulative from start',
            values: months.map((m) => {
              const v = value(flow.cumulative, m);
              return v === undefined ? '' : money(v);
            }),
          },
        ]}
        onDrag={(bar, kind, n, done) => {
          const item = saved.find((i) => i.id === bar.id);
          if (!item) return;
          const next = n ? dragItem(item, kind, n) : null;
          setDraft(next);
          if (!done || !next) {
            if (done) setDraft(null);
            return;
          }
          const body = { rev: item.rev, start: next.start, end: next.end };
          void run(() => v04.moveItem(p, s, item.id, body)).finally(() => setDraft(null));
        }}
      />
    </>
  );
}
