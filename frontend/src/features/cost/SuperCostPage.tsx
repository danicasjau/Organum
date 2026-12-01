import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import type { ThemeMode } from '../../app/App';
import { Banner, DataGrid, Spinner, Text, type DataGridColumn } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { cssColor, errorText, money, v04, type SuperGroup, type SuperScope } from '../../lib/api/v04';
import { AuthenticatedShell } from '../auth/AuthenticatedShell';
import '../project/project.css';
import { ExportLinks, MultiSelect } from './CostControls';
import './cost.css';
import { FinancingGantt } from './FinancingTab';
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

function Totals({ title, rows }: { title: string; rows: SuperGroup[] }) {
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

function ShareSegment({ scope }: { scope: SuperScope }) {
  const ref = useRef<HTMLDivElement>(null);
  useCssVarRef(ref, '--share', `${scope.share_pct}%`);
  useCssVarRef(ref, '--dot', cssColor(scope.studio_color));
  return (
    <div ref={ref} className="org-xshare-seg" title={`${scope.studio_name}: ${scope.share_pct}%`}>
      {scope.studio_name} {scope.share_pct}%
    </div>
  );
}

const ITEM_COLS: DataGridColumn[] = [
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
const SOURCE_COLS: DataGridColumn[] = [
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

export function SuperCostPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const [projects, setProjects] = useState<string[]>([]);
  const [studios, setStudios] = useState<string[]>([]);
  const parts = [
    ...projects.map((p) => `project=${encodeURIComponent(p)}`),
    ...studios.map((s) => `studio=${encodeURIComponent(s)}`),
  ];
  const query = parts.length ? `?${parts.join('&')}` : '';
  const { data, error, isLoading } = useQuery({
    queryKey: ['cost', 'super', query],
    queryFn: () => v04.superOverview(query),
  });
  const { data: full } = useQuery({
    queryKey: ['cost', 'super', ''],
    queryFn: () => v04.superOverview(''),
  });
  const scopes = data?.scopes ?? [];
  const label = (s: SuperScope) => ({ project: s.project_title, company: s.studio_name });
  const items = scopes.flatMap((s) =>
    s.items.map((i) => ({ ...i, ...label(s), tags: i.tags.join(', '), paid: i.paid ? 'Yes' : 'No' })),
  );
  const sources = scopes.flatMap((s) => s.financing.sources.map((x) => ({ ...x, ...label(s) })));
  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText="Super Admin Cost Control">
      <div className="org-xpage">
        <div className="org-xpage__bar">
          <MultiSelect
            label="Projects"
            options={(full?.projects ?? []).map((p) => ({ value: p.id, label: p.name }))}
            value={projects}
            onChange={setProjects}
          />
          <MultiSelect
            label="Companies"
            options={(full?.studios ?? []).map((p) => ({ value: p.id, label: p.name }))}
            value={studios}
            onChange={setStudios}
          />
          <span className="org-xpage__grow" />
          <ExportLinks label="all projects" url={(f) => v04.superExportUrl(f, query)} />
        </div>
        {error && <Banner severity="danger">{errorText(error)}</Banner>}
        {isLoading && <Spinner label="Loading costs" />}
        {data && (
          <>
            <Totals title="By project" rows={data.projects} />
            <Totals title="By production company" rows={data.studios} />
            <Text variant="accent">Share of production</Text>
            {data.projects.map((p) => (
              <div key={p.id} className="org-xshare">
                <Text>{p.name}</Text>
                <div className="org-xshare__bar">
                  {scopes
                    .filter((s) => s.project_uuid === p.id && s.share_pct > 0)
                    .map((s) => (
                      <ShareSegment key={s.studio_id} scope={s} />
                    ))}
                </div>
              </div>
            ))}
            <Text variant="accent">Financing plan, all projects</Text>
            {scopes
              .filter((s) => s.financing.sources.some((x) => x.dates.length))
              .map((s) => (
                <FinancingGantt
                  key={`${s.project_uuid}${s.studio_id}`}
                  sources={s.financing.sources}
                  canDrag={false}
                  prefix={`${s.project_title} · `}
                />
              ))}
            <Text variant="accent">All money sources</Text>
            <div className="org-cost-grid">
              <DataGrid ariaLabel="All money sources" columns={SOURCE_COLS} rows={sources} getRowId={(r) => String(r.id)} />
            </div>
            <Text variant="accent">All costs</Text>
            <div className="org-cost-grid">
              <DataGrid ariaLabel="All costs" columns={ITEM_COLS} rows={items} getRowId={(r) => String(r.id)} />
            </div>
          </>
        )}
      </div>
    </AuthenticatedShell>
  );
}
