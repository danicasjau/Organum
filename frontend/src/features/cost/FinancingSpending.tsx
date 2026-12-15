import { useState } from 'react';
import { Button, Dialog, Text, TextField } from '../../components/ui';
import { money, v04, type CostScope, type Financing } from '../../lib/api/v04';
import { useT } from '../../lib/i18n';
import { SeriesChart, Tile, type ChartSeries } from './CostCharts';
import { addMonths } from './costModel';
import type { Run } from './FinancingTab';

/** Running total; a month without a value adds nothing. */
export function cumulate(values: ReadonlyArray<number | null>): number[] {
  let run = 0;
  return values.map((v) => {
    run = Math.round((run + (v ?? 0)) * 100) / 100;
    return run;
  });
}

/** Months ("YYYY-MM") from `first` to `last`, both included. */
export function monthRange(first: string, last: string): string[] {
  const out: string[] = [];
  for (let m = first; m <= last && out.length < 240; m = addMonths(`${m}-01`, 1).slice(0, 7)) {
    out.push(m);
  }
  return out;
}

/** "" is no expectation (null); "1 234,5" and "1,234.50" both read as numbers; NaN if not. */
export function parseAmount(text: string): number | null {
  const raw = text.trim().replace(/\s/g, '');
  if (!raw) return null;
  const comma = raw.lastIndexOf(',');
  const dot = raw.lastIndexOf('.');
  const decimal = comma > dot ? ',' : '.';
  const clean = raw
    .split(decimal === ',' ? '.' : ',')
    .join('')
    .replace(',', '.');
  return /^-?\d+(\.\d+)?$/.test(clean) ? Number(clean) : Number.NaN;
}

function thisMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

/** Expected spending per month, edited as one table. Empty cells have no expectation. */
function ProjectionDialog({
  scope,
  data,
  run,
  onClose,
}: {
  scope: CostScope;
  data: Financing;
  run: Run;
  onClose: () => void;
}) {
  const t = useT();
  const known = [...data.spending.months, ...Object.keys(data.projection)].sort();
  const [first, setFirst] = useState(known[0] ?? thisMonth());
  const [last, setLast] = useState(
    known[known.length - 1] ?? addMonths(`${thisMonth()}-01`, 11).slice(0, 7),
  );
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(data.projection).map(([m, v]) => [m, String(v)])),
  );
  const months = monthRange(first, last);
  const parsed = Object.fromEntries(months.map((m) => [m, parseAmount(values[m] ?? '')]));
  const bad = months.filter((m) => Number.isNaN(parsed[m]));
  const total = months.reduce((n, m) => n + (parsed[m] || 0), 0);
  const save = () => {
    const out: Record<string, number> = {};
    for (const m of months) {
      const v = parsed[m];
      if (v !== null && v !== undefined && !Number.isNaN(v)) out[m] = v;
    }
    void run(() => v04.putProjection(scope.project_uuid, scope.studio_id, out)).then(
      (ok) => ok && onClose(),
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t('Expected spending per month')}
      footer={
        <>
          <Button onClick={() => setValues({})}>{t('Clear all')}</Button>
          <Button variant="primary" disabled={bad.length > 0} onClick={save}>
            {t('Save')}
          </Button>
        </>
      }
    >
      <div className="org-xpage">
        <Text variant="muted">
          {t('Optional. Leave a month empty when you expect nothing in particular.')}
        </Text>
        <div className="org-xpage__bar">
          <Button size="sm" onClick={() => setFirst(addMonths(`${first}-01`, -1).slice(0, 7))}>
            {t('Add an earlier month')}
          </Button>
          <Button size="sm" onClick={() => setLast(addMonths(`${last}-01`, 1).slice(0, 7))}>
            {t('Add a later month')}
          </Button>
        </div>
        <table className="org-xmatrix" aria-label={t('Expected spending per month')}>
          <thead>
            <tr>
              <th>{t('Month')}</th>
              <th>{t('Expected')}</th>
              <th>{t('Already budgeted')}</th>
            </tr>
          </thead>
          <tbody>
            {months.map((m) => {
              const at = data.spending.months.indexOf(m);
              return (
                <tr key={m}>
                  <td>{m}</td>
                  <td>
                    <TextField
                      aria-label={`${t('Expected')} ${m}`}
                      inputMode="decimal"
                      aria-invalid={bad.includes(m) || undefined}
                      value={values[m] ?? ''}
                      onChange={(e) => setValues({ ...values, [m]: e.target.value })}
                    />
                  </td>
                  <td data-num="true">{at >= 0 ? money(data.spending.budgeted[at] ?? 0) : ''}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {bad.length > 0 && (
          <Text variant="danger">
            {t('Not a number:')} {bad.join(', ')}
          </Text>
        )}
        <div className="org-cost-totals">
          <strong>
            {t('Expected in total')} {money(total)}
          </strong>
        </div>
      </div>
    </Dialog>
  );
}

/** Financing: what has been spent, what the budget plans, and (optionally) what was expected. */
export function FinancingSpending({
  scope,
  data,
  run,
}: {
  scope: CostScope;
  data: Financing;
  run: Run;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const sp = data.spending;
  const planned = sp.projected.some((v) => v !== null);
  const spent = sp.spent.reduce((n, v) => n + v, 0);
  const budgeted = sp.budgeted.reduce((n, v) => n + v, 0);
  const granted = data.totals.granted ?? 0;
  const monthly: ChartSeries[] = [
    { name: t('Budgeted'), values: sp.budgeted, kind: 'columns' },
    { name: t('Spent'), values: sp.spent, kind: 'columns' },
    ...(planned
      ? [{ name: t('Expected'), values: sp.projected, kind: 'line' as const, dashed: true }]
      : []),
  ];
  const running: ChartSeries[] = [
    { name: t('Budgeted'), values: cumulate(sp.budgeted), kind: 'line' },
    { name: t('Spent'), values: cumulate(sp.spent), kind: 'line' },
    ...(planned
      ? [
          {
            name: t('Expected'),
            values: cumulate(sp.projected),
            kind: 'line' as const,
            dashed: true,
          },
        ]
      : []),
  ];
  return (
    <section className="org-xpage" aria-label={t('Spending')}>
      <div className="org-xpage__bar">
        <Text variant="accent">{t('Spending')}</Text>
        <span className="org-xpage__grow" />
        <Button size="sm" disabled={!scope.can_write} onClick={() => setEditing(true)}>
          {planned ? t('Edit expected spending…') : t('Add expected spending…')}
        </Button>
      </div>
      <div className="org-vtiles">
        <Tile label={t('Spent (paid costs)')} value={money(spent)} />
        <Tile label={t('Budgeted')} value={money(budgeted)} />
        <Tile label={t('Granted')} value={money(granted)} />
        <Tile label={t('Granted minus spent')} value={money(granted - spent)} />
      </div>
      <div className="org-vgrid">
        <SeriesChart title={t('Spending per month')} months={sp.months} series={monthly} />
        <SeriesChart title={t('Cumulative spending')} months={sp.months} series={running} />
      </div>
      {editing && (
        <ProjectionDialog scope={scope} data={data} run={run} onClose={() => setEditing(false)} />
      )}
    </section>
  );
}
