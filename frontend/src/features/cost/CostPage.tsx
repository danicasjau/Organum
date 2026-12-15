import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Badge,
  Banner,
  Button,
  Dialog,
  SideNav,
  Spinner,
  Text,
  useToast,
  ViewSwitcher,
} from '../../components/ui';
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

/** Financing: money sources, their calendar and the spending graphs. Budget: the costs. */
const TABS = [
  { id: 'financing', label: 'Financing' },
  { id: 'budget', label: 'Budget' },
];
/** Old `?tab=…` and `/costs?section=…` addresses. */
const OLD_TABS: Record<string, string> = {
  graphs: 'overview',
  projects: 'totals',
  studios: 'totals',
  share: 'totals',
  plan: 'financing',
  sources: 'financing',
  items: 'budget',
  spending: 'budget',
  cashflow: 'budget',
  saves: 'budget',
};
/** The permission (and export) name of each tab. */
const PERMISSION: Record<string, string> = { financing: 'financing', budget: 'spending' };

function ScopeView({ scope, tab, run }: { scope: CostScope; tab: string; run: Run }) {
  if (scope.denied_tabs.includes(PERMISSION[tab] ?? tab)) {
    return <Banner severity="info">This tab is hidden for you in {scope.studio_name}.</Banner>;
  }
  return tab === 'budget' ? (
    <BudgetTab scope={scope} run={run} />
  ) : (
    <FinancingTab scope={scope} run={run} />
  );
}

const BUDGET_VIEW = 'organum.budget.view';

/** The costs, as a table or on the month calendar. */
function BudgetTab({ scope, run }: { scope: CostScope; run: Run }) {
  const t = useT();
  const calendar = !scope.denied_tabs.includes('cashflow');
  const [view, setView] = useState<string>(() => {
    try {
      return localStorage.getItem(BUDGET_VIEW) ?? 'table';
    } catch {
      return 'table';
    }
  });
  const shown = calendar ? view : 'table';
  return (
    <>
      {calendar && (
        <div className="org-xpage__bar">
          <ViewSwitcher
            ariaLabel="Budget view"
            items={[
              { id: 'table', label: t('Table') },
              { id: 'calendar', label: t('Calendar') },
            ]}
            activeId={shown}
            onChange={(id) => {
              setView(id);
              try {
                localStorage.setItem(BUDGET_VIEW, id);
              } catch {
                /* private mode */
              }
            }}
          />
        </div>
      )}
      {shown === 'calendar' ? (
        <CashflowTab scope={scope} run={run} />
      ) : (
        <SpendingTab scope={scope} run={run} />
      )}
    </>
  );
}

/** Saved versions of one studio's costs, opened from its bar. */
function VersionsButton({ scope, run }: { scope: CostScope; run: Run }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  if (scope.denied_tabs.includes('saves')) return null;
  return (
    <>
      <Button size="sm" onClick={() => setOpen(true)}>
        {t('Versions…')}
      </Button>
      {open && (
        <Dialog open wide onOpenChange={setOpen} title={`${t('Versions')} · ${scope.studio_name}`}>
          <SavesTab scope={scope} run={run} />
        </Dialog>
      )}
    </>
  );
}

function Overview({ scopes, byStudio }: { scopes: ReadonlyArray<CostScope>; byStudio: boolean }) {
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
  // One bar per studio (or per project inside one studio).
  const groups = new Map<
    string,
    { label: string; budget: number; granted: number; projected: number }
  >();
  financed.forEach((s, i) => {
    const key = byStudio ? s.studio_id : s.project_uuid;
    const g = groups.get(key) ?? {
      label: byStudio ? s.studio_name : s.project_title,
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
    const key = byStudio ? s.studio_id : s.project_uuid;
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
          title={byStudio ? 'By production studio' : 'By project'}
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

/** Totals by project and studio, and the share of each studio (Admin and Executive Producer). */
function ExecutiveTotals({ query }: { query: string }) {
  const { data, error, isLoading } = useQuery({
    queryKey: ['cost', 'super', query],
    queryFn: () => v04.superOverview(query),
  });
  if (error) return <Banner severity="danger">{errorText(error)}</Banner>;
  if (isLoading || !data) return <Spinner label="Loading costs" />;
  return (
    <>
      <Totals title="By production studio" rows={data.studios} />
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
 * Cost Control. `project`: the selected project (topbar COST). `studios`: every project of the
 * studios the person can see (main panel, /costs), grouped by studio.
 */
export function CostContent({ mode = 'project' }: { mode?: 'project' | 'studios' }) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isSuper = useAuthStore((s) => s.auth?.is_super ?? false);
  const [params, setParams] = useSearchParams();
  const project = useProjectStore((s) => s.activeProjectUuid);
  const {
    data: scopes = [],
    error,
    isLoading,
  } = useQuery({
    queryKey: ['cost', 'scopes'],
    queryFn: () => v04.costScopes(),
  });
  const several = mode === 'studios';
  const mine = several ? scopes : scopes.filter((s) => s.project_uuid === project);
  // Default: every studio (and project) this person can see.
  const [studios, setStudios] = useState<string[]>([]);
  const [projects, setProjects] = useState<string[]>([]);
  const shown = mine.filter(
    (c) =>
      (studios.length === 0 || studios.includes(c.studio_id)) &&
      (projects.length === 0 || projects.includes(c.project_uuid)),
  );
  const old = params.get('section');
  const asked = params.get('tab') ?? old ?? '';
  const named = OLD_TABS[asked] ?? asked;
  // The project page has no aggregate graphs: they live in Financing there.
  const tabs = [
    ...(several ? [{ id: 'overview', label: 'Graphs' }] : []),
    ...TABS,
    ...(several && isSuper ? [{ id: 'totals', label: 'Totals' }] : []),
  ];
  const tab = tabs.some((x) => x.id === named) ? named : (tabs[0]?.id ?? 'financing');
  const unique = <T,>(rows: T[], key: (r: T) => string) => [
    ...new Map(rows.map((r) => [key(r), r])).values(),
  ];
  const studioList = unique(mine, (s) => s.studio_id);
  const projectList = unique(mine, (s) => s.project_uuid);
  const query = [
    ...projects.map((p) => `project=${encodeURIComponent(p)}`),
    ...studios.map((s) => `studio=${encodeURIComponent(s)}`),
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
          url={(f) =>
            v04.costExportUrl(scope.project_uuid, scope.studio_id, PERMISSION[tab] ?? tab, f)
          }
        />
        <a
          className="org-btn"
          data-size="sm"
          href={v04.costExportUrl(scope.project_uuid, scope.studio_id, 'all', 'pdf')}
          download
        >
          {t('Download full PDF')}
        </a>
        <VersionsButton scope={scope} run={run} />
      </div>
      <ScopeView scope={scope} tab={tab} run={run} />
    </section>
  );
  return (
    <div className="org-sidenav-shell org-cost-shell">
      <SideNav<string>
        ariaLabel={t('Cost tab')}
        activeId={tab}
        onSelect={(id) => setParams({ tab: id })}
        groups={[{ title: t('Cost'), items: tabs.map((x) => ({ id: x.id, label: t(x.label) })) }]}
      />
      <div className="org-xpage" data-ui={several ? 'cost-studios' : 'cost-project'}>
        <div className="org-xpage__bar">
          <MultiSelect
            label={t('Studios')}
            options={studioList.map((c) => ({ value: c.studio_id, label: c.studio_name }))}
            value={studios}
            onChange={setStudios}
          />
          {several && (
            <MultiSelect
              label={t('Projects')}
              options={projectList.map((c) => ({ value: c.project_uuid, label: c.project_title }))}
              value={projects}
              onChange={setProjects}
            />
          )}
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
              ? 'No studio is available to you yet. Admin or Executive Producer assigns production studios to projects.'
              : 'No production studio of this project is available to you. Admin or Executive Producer can add one in Studios, below the selected project.'}
          </Text>
        )}
        {tab === 'totals' && several && isSuper && (
          <ExecutiveTotals query={query ? `?${query}` : ''} />
        )}
        {tab === 'overview' && shown.length > 0 && <Overview scopes={shown} byStudio={several} />}
        {tab !== 'overview' &&
          tab !== 'totals' &&
          (several
            ? studioList
                .filter((c) => shown.some((s) => s.studio_id === c.studio_id))
                .map((c) => (
                  <section key={c.studio_id} className="org-xpage org-cost-studio">
                    <h2 className="org-cost-studio__title">{c.studio_name}</h2>
                    {shown.filter((s) => s.studio_id === c.studio_id).map(section)}
                  </section>
                ))
            : shown.map(section))}
      </div>
    </div>
  );
}
