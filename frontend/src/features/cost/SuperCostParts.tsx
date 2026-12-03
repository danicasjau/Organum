import { useRef } from 'react';
import { Text, type DataGridColumn } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { cssColor, money, type SuperGroup, type SuperScope } from '../../lib/api/v04';
import '../project/project.css';
import './super.css';

const MONEY: [keyof SuperGroup, string][] = [
  ['budget', 'Budget'],
  ['expected', 'Expected'],
  ['granted', 'Granted'],
  ['spent', 'Spent (paid)'],
  ['projected', 'Projected'],
  ['remaining', 'Remaining'],
  ['incentive_amount', 'Incentives'],
  ['incentive_claimed', 'Claimed'],
];

export function Totals({ title, rows }: { title: string; rows: SuperGroup[] }) {
  return (
    <>
      <Text variant="accent">{title}</Text>
      <table className="org-xmatrix">
        <thead>
          <tr>
            <th>Name</th>
            {MONEY.map(([k, label]) => (
              <th key={k}>{label}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id}>
              <td>{r.name}</td>
              {MONEY.map(([k]) => (
                <td key={k} data-num="true">
                  {money(r[k] as number)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

export function ShareSegment({ scope }: { scope: SuperScope }) {
  const ref = useRef<HTMLDivElement>(null);
  useCssVarRef(ref, '--share', `${scope.share_pct}%`);
  useCssVarRef(ref, '--dot', cssColor(scope.studio_color));
  return (
    <div ref={ref} className="org-xshare-seg" title={`${scope.studio_name}: ${scope.share_pct}%`}>
      {scope.studio_name} {scope.share_pct}%
    </div>
  );
}

export const ITEM_COLS: DataGridColumn[] = [
  { key: 'project', header: 'Project', width: 160 },
  { key: 'company', header: 'Company', width: 140 },
  { key: 'name', header: 'Cost', width: 220 },
  { key: 'type', header: 'Type', width: 100 },
  { key: 'start', header: 'Start', width: 110 },
  { key: 'end', header: 'End', width: 110, toText: (v) => String(v ?? '') },
  { key: 'tags', header: 'Tags', width: 160 },
  { key: 'paid', header: 'Paid', width: 70 },
  { key: 'base', header: 'Amount', width: 120, numeric: true },
  { key: 'projected', header: 'Projected', width: 120, numeric: true },
];
export const SOURCE_COLS: DataGridColumn[] = [
  { key: 'project', header: 'Project', width: 160 },
  { key: 'company', header: 'Company', width: 140 },
  { key: 'name', header: 'Source', width: 220 },
  { key: 'origin', header: 'Origin', width: 90 },
  { key: 'expected', header: 'Expected', width: 120, numeric: true },
  { key: 'granted', header: 'Granted', width: 120, numeric: true },
  { key: 'difference', header: 'Difference', width: 120, numeric: true },
  { key: 'next_date', header: 'Next date', width: 110, toText: (v) => String(v ?? '') },
  { key: 'incentive_amount', header: 'Incentive', width: 120, numeric: true },
  { key: 'pct_incentive_left', header: '% left to claim', width: 120, numeric: true },
];
