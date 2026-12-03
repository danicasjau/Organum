import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Badge, Banner, Spinner, Text, ViewSwitcher, useToast } from '../../components/ui';
import { errorText, money, v04, type CostScope } from '../../lib/api/v04';
import { useT } from '../../lib/i18n';
import { useAuthStore } from '../auth/authStore';
import { useProjectStore } from '../project/projectStore';
import '../project/project.css';
import { CashflowTab } from './CashflowTab';
import { CostGraphs, GroupedBars, Tile } from './CostCharts';
import { ExportLinks, MultiSelect } from './CostControls';
import './cost.css';
import { FinancingTab, type Run } from './FinancingTab';
import { SavesTab } from './SavesTab';
import { SpendingTab } from './SpendingTab';
import { ShareSegment, Totals } from './SuperCostParts';

const TABS = [
  { id: 'overview', label: 'Graphs' },
  { id: 'financing', label: 'Budget & Financing' },
  { id: 'spending', label: 'Spending' },
  { id: 'cashflow', label: 'Cashflow' },
  { id: 'saves', label: 'Saves' },
];
/** Old `/costs?section=…` addresses. */
const OLD_SECTIONS: Record<string, string> = {
  graphs: 'overview',
  projects: 'totals',
  companies: 'totals',
  share: 'totals',
  plan: 'financing',
  sources: 'financing',
  items: 'spending',
};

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

function Overview({ scopes, byCompany }: { scopes: ReadonlyArray<CostScope>; byCompany: boolean }) {
  const shown = scopes.filter((s) => !s.denied_tabs.includes('spending'));
  const items = useQueries({
    queries: shown.map((s) => ({
      queryKey: ['cost', 'items', s.project_uuid, s.studio_id, false],
      queryFn: () => v04.costItems(s.project_uuid, s.studio_id, false),
    })),
  });
  const financed = scopes.filter((s) => !s.denied_tabs.includes('financing'));
  const plans = useQueries({
    queries: financed.map((s) => ({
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
  // One bar per company (or per project inside one company).
  const groups = new Map<string, { label: string; budget: number; granted: number; projected: number }>();
  financed.forEach((s, i) => {
    const key = byCompany ? s.studio_id : s.project_uuid;
    const g = groups.get(key) ?? {
      label: byCompany ? s.studio_name : s.project_title,
      budget: 0,
      granted: 0,
      projected: 0,
    };
    const plan = plans[i]?.data;
    g.budget += plan?.total_budget ?? 0;
    g.granted += (plan?.sources ?? []).reduce((n, x) => n + x.granted, 0);
    groups.set(key, g);
  });
  shown.forEach((s, i) => {
    const key = byCompany ? s.studio_id : s.project_uuid;
    const g = groups.get(key);
    if (g) g.projected += (items[i]?.data ?? []).reduce((n, x) => n + x.projected, 0);
  });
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
      {groups.size > 1 && (
        <GroupedBars
          title={byCompany ? 'By production company' : 'By project'}
          series={['Budget', 'Granted', 'Projected']}
          rows={[...groups.values()].map((g) => ({
            label: g.label,
            values: [g.budget, g.granted, g.projected],
          }))}
        />
      )}
      <CostGraphs items={costs} sources={sources} />
    </>
  );
}

/** Totals by project and company, and the share of each company (Admin and Executive Producer). */
function ExecutiveTotals({ query }: { query: string }) {
  const { data, error, isLoading } = useQuery({
    queryKey: ['cost', 'super', query],
    queryFn: () => v04.superOverview(query),
  });
  if (error) return <Banner severity="danger">{errorText(error)}</Banner>;
  if (isLoading || !data) return <Spinner label="Loading costs" />;
  return (
    <>
      <Totals title="By production company" rows={data.studios} />
      <Totals title="By project" rows={data.projects} />
      <Text variant="accent">Share of production</Text>
      {data.projects.map((p) => (
        <div key={p.id} className="org-xshare">
          <Text>{p.name}</Text>
          <div className="org-xshare__bar">
            {data.scopes
              .filter((s) => s.project_uuid === p.id && s.share_pct > 0)
              .map((s) => (
                <ShareSegment key={s.studio_id} scope={s} />
              ))}
          </div>
        </div>
      ))}
    </>
  );
}

/**
 * Cost Control. `project`: the selected project (topbar COST). `companies`: every project of the
 * companies the person can see (main panel, /costs), grouped by company.
 */
export function CostContent({ mode = 'project' }: { mode?: 'project' | 'companies' }) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isSuper = useAuthStore((s) => s.auth?.is_super ?? false);
  const [params, setParams] = useSearchParams();
  const project = useProjectStore((s) => s.activeProjectUuid);
  const { data: scopes = [], error, isLoading } = useQuery({
    queryKey: ['cost', 'scopes'],
    queryFn: () => v04.costScopes(),
  });
  const several = mode === 'companies';
  const mine = several ? scopes : scopes.filter((s) => s.project_uuid === project);
  // Default: every company (and project) this person can see.
  const [companies, setCompanies] = useState<string[]>([]);
  const [projects, setProjects] = useState<string[]>([]);
  const shown = mine.filter(
    (c) =>
      (companies.length === 0 || companies.includes(c.studio_id)) &&
      (projects.length === 0 || projects.includes(c.project_uuid)),
  );
  const old = params.get('section');
  const tab = params.get('tab') ?? (old && OLD_SECTIONS[old]) ?? 'overview';
  const tabs = [...TABS, ...(several && isSuper ? [{ id: 'totals', label: 'Totals' }] : [])];
  const unique = <T,>(rows: T[], key: (r: T) => string) =>
    [...new Map(rows.map((r) => [key(r), r])).values()];
  const companyList = unique(mine, (s) => s.studio_id);
  const projectList = unique(mine, (s) => s.project_uuid);
  const query = [
    ...projects.map((p) => `project=${encodeURIComponent(p)}`),
    ...companies.map((s) => `studio=${encodeURIComponent(s)}`),
  ].join('&');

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
  const section = (scope: CostScope) => (
    <section
      key={`${scope.project_uuid}${scope.studio_id}${tab}`}
      className="org-xpage"
      aria-label={several ? `${scope.studio_name} · ${scope.project_title}` : scope.studio_name}
    >
      <div className="org-xpage__bar">
        <Text variant="accent">{several ? scope.project_title : scope.studio_name}</Text>
        {!scope.can_write && <Badge tone="neutral">{t('Read-only')}</Badge>}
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
          {t('Download full PDF')}
        </a>
      </div>
      <ScopeView scope={scope} tab={tab} run={run} />
    </section>
  );
  return (
    <div className="org-xpage" data-ui={several ? 'cost-companies' : 'cost-project'}>
      <div className="org-xpage__bar">
        <MultiSelect
          label={t('Companies')}
          options={companyList.map((c) => ({ value: c.studio_id, label: c.studio_name }))}
          value={companies}
          onChange={setCompanies}
        />
        {several && (
          <MultiSelect
            label={t('Projects')}
            options={projectList.map((c) => ({ value: c.project_uuid, label: c.project_title }))}
            value={projects}
            onChange={setProjects}
          />
        )}
        <ViewSwitcher
          ariaLabel="Cost tab"
          items={tabs.map((x) => ({ ...x, label: t(x.label) }))}
          activeId={tab}
          onChange={(id) => setParams({ tab: id })}
        />
        {several && isSuper && (
          <>
            <span className="org-xpage__grow" />
            <ExportLinks
              label="all projects"
              url={(f) => v04.superExportUrl(f, query ? `?${query}` : '')}
            />
          </>
        )}
      </div>
      {error && <Banner severity="danger">{errorText(error)}</Banner>}
      {isLoading && <Spinner label="Loading costs" />}
      {!isLoading && !error && mine.length === 0 && (
        <Text variant="muted">
          {several
            ? 'No company is available to you yet. Admin or Executive Producer assigns production companies to projects.'
            : 'No production company of this project is available to you. Admin or Executive Producer can add one in Studios, below the selected project.'}
        </Text>
      )}
      {tab === 'totals' && several && isSuper && (
        <ExecutiveTotals query={query ? `?${query}` : ''} />
      )}
      {tab === 'overview' && shown.length > 0 && <Overview scopes={shown} byCompany={several} />}
      {tab !== 'overview' &&
        tab !== 'totals' &&
        (several
          ? companyList
              .filter((c) => shown.some((s) => s.studio_id === c.studio_id))
              .map((c) => (
                <section key={c.studio_id} className="org-xpage org-cost-company">
                  <h2 className="org-cost-company__title">{c.studio_name}</h2>
                  {shown.filter((s) => s.studio_id === c.studio_id).map(section)}
                </section>
              ))
          : shown.map(section))}
    </div>
  );
}
