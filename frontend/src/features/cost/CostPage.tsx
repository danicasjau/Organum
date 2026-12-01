import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Banner, Spinner, Text, ViewSwitcher, useToast } from '../../components/ui';
import { errorText, money, v04, type CostScope } from '../../lib/api/v04';
import { useProjectStore } from '../project/projectStore';
import '../project/project.css';
import { CashflowTab } from './CashflowTab';
import { CostGraphs, Tile } from './CostCharts';
import { ExportLinks, MultiSelect } from './CostControls';
import './cost.css';
import { FinancingTab, type Run } from './FinancingTab';
import { SavesTab } from './SavesTab';
import { SpendingTab } from './SpendingTab';

const TABS = [
  { id: 'overview', label: 'Graphs' },
  { id: 'financing', label: 'Budget & Financing' },
  { id: 'spending', label: 'Spending' },
  { id: 'cashflow', label: 'Cashflow' },
  { id: 'saves', label: 'Saves' },
];

function ScopeView({ scope, tab, run }: { scope: CostScope; tab: string; run: Run }) {
  if (scope.denied_tabs.includes(tab)) {
    return <Banner severity="info">This tab is hidden for you in {scope.studio_name}.</Banner>;
  }
  switch (tab) {
    case 'spending':
      return <SpendingTab scope={scope} run={run} />;
    case 'cashflow':
      return <CashflowTab scope={scope} run={run} />;
    case 'saves':
      return <SavesTab scope={scope} run={run} />;
    default:
      return <FinancingTab scope={scope} run={run} />;
  }
}

function Overview({ scopes }: { scopes: ReadonlyArray<CostScope> }) {
  const shown = scopes.filter((s) => !s.denied_tabs.includes('spending'));
  const items = useQueries({
    queries: shown.map((s) => ({
      queryKey: ['cost', 'items', s.project_uuid, s.studio_id, false],
      queryFn: () => v04.costItems(s.project_uuid, s.studio_id, false),
    })),
  });
  const plans = useQueries({
    queries: scopes
      .filter((s) => !s.denied_tabs.includes('financing'))
      .map((s) => ({
        queryKey: ['cost', 'financing', s.project_uuid, s.studio_id],
        queryFn: () => v04.financing(s.project_uuid, s.studio_id),
      })),
  });
  if ([...items, ...plans].some((r) => r.isLoading)) return <Spinner label="Loading costs" />;
  const costs = items.flatMap((r) => r.data ?? []);
  const sources = plans.flatMap((r) => r.data?.sources ?? []);
  const cents = (n: number) => Math.round(n * 100);
  const projected = costs.reduce((n, i) => n + cents(i.projected), 0) / 100;
  const paid = costs.reduce((n, i) => n + (i.paid ? cents(i.projected) : 0), 0) / 100;
  const granted = sources.reduce((n, s) => n + cents(s.granted), 0) / 100;
  return (
    <>
      <div className="org-vtiles">
        <Tile
          label="Budget"
          value={money(plans.reduce((n, r) => n + cents(r.data?.total_budget ?? 0), 0) / 100)}
        />
        <Tile label="Granted" value={money(granted)} />
        <Tile label="Projected cost" value={money(projected)} />
        <Tile label="Spent (paid)" value={money(paid)} />
        <Tile label="Remaining" value={money(granted - paid)} />
      </div>
      <CostGraphs items={costs} sources={sources} />
    </>
  );
}

/** Cost of the selected project (Settings > Cost). */
export function CostContent() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const project = useProjectStore((s) => s.activeProjectUuid);
  const { data: scopes = [], error, isLoading } = useQuery({
    queryKey: ['cost', 'scopes'],
    queryFn: () => v04.costScopes(),
  });
  const companies = scopes.filter((s) => s.project_uuid === project);
  // Default: every production company of the project that this person can see.
  const [picked, setPicked] = useState<string[]>([]);
  const shown = companies.filter((c) => picked.length === 0 || picked.includes(c.studio_id));
  const tab = params.get('tab') ?? 'overview';

  const run: Run = async (job) => {
    let ok = true;
    try {
      await job();
    } catch (err) {
      ok = false;
      toast.push('danger', errorText(err));
    }
    // After a conflict the screen must show what the other person saved.
    await queryClient.invalidateQueries({ queryKey: ['cost'] });
    return ok;
  };
  return (
    <div className="org-xpage">
      <div className="org-xpage__bar">
        <MultiSelect
          label="Companies"
          options={companies.map((c) => ({ value: c.studio_id, label: c.studio_name }))}
          value={picked}
          onChange={setPicked}
        />
        <ViewSwitcher
          ariaLabel="Cost tab"
          items={TABS}
          activeId={tab}
          onChange={(id) => setParams({ section: 'cost', tab: id })}
        />
      </div>
      {error && <Banner severity="danger">{errorText(error)}</Banner>}
      {!isLoading && !error && companies.length === 0 && (
        <Text variant="muted">
          No production company of this project is available to you. Admin or Executive Producer
          can add one in Studios, below the selected project.
        </Text>
      )}
      {tab === 'overview' && shown.length > 0 && <Overview scopes={shown} />}
      {tab !== 'overview' &&
        shown.map((scope) => (
          <section
            key={`${scope.studio_id}${tab}`}
            className="org-xpage"
            aria-label={scope.studio_name}
          >
            <div className="org-xpage__bar">
              <Text variant="accent">{scope.studio_name}</Text>
              {!scope.can_write && <Badge tone="neutral">Read-only</Badge>}
              <span className="org-xpage__grow" />
              <ExportLinks
                label={tab}
                url={(f) => v04.costExportUrl(scope.project_uuid, scope.studio_id, tab, f)}
              />
              <a
                className="org-btn"
                data-size="sm"
                href={v04.costExportUrl(scope.project_uuid, scope.studio_id, 'all', 'pdf')}
                download
              >
                Download full PDF
              </a>
            </div>
            <ScopeView scope={scope} tab={tab} run={run} />
          </section>
        ))}
    </div>
  );
}
