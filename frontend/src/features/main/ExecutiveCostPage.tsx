import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Banner, DataGrid, SideNav, Spinner, Text } from '../../components/ui';
import { errorText, money, v04, type SuperOverview, type SuperScope } from '../../lib/api/v04';
import { CostGraphs, GroupedBars, Tile } from '../cost/CostCharts';
import { ExportLinks, MultiSelect } from '../cost/CostControls';
import '../cost/cost.css';
import { FinancingGantt } from '../cost/FinancingTab';
import { ITEM_COLS, ShareSegment, SOURCE_COLS, Totals } from '../cost/SuperCostParts';
import '../project/project.css';
import { MainShell } from './MainShell';

const INDEX = [
  {
    title: 'Overview',
    items: [
      { id: 'graphs', label: 'Graphs' },
      { id: 'projects', label: 'By project' },
      { id: 'companies', label: 'By company' },
      { id: 'share', label: 'Share of production' },
    ],
  },
  {
    title: 'Detail',
    items: [
      { id: 'plan', label: 'Financing plan' },
      { id: 'sources', label: 'Money sources' },
      { id: 'items', label: 'Costs' },
    ],
  },
] as const;

const label = (s: SuperScope) => ({ project: s.project_title, company: s.studio_name });

function Graphs({ data }: { data: SuperOverview }) {
  const sum = (k: 'budget' | 'granted' | 'projected' | 'spent' | 'remaining') =>
    money(data.projects.reduce((n, p) => n + p[k], 0));
  return (
    <>
      <div className="org-vtiles">
        <Tile label="Budget" value={sum('budget')} />
        <Tile label="Granted" value={sum('granted')} />
        <Tile label="Projected cost" value={sum('projected')} />
        <Tile label="Spent (paid)" value={sum('spent')} />
        <Tile label="Remaining" value={sum('remaining')} />
      </div>
      <div className="org-vgrid">
        {(
          [
            ['By project', data.projects],
            ['By production company', data.studios],
          ] as const
        ).map(([title, rows]) => (
          <GroupedBars
            key={title}
            title={title}
            series={['Budget', 'Granted', 'Projected']}
            rows={rows.map((r) => ({ label: r.name, values: [r.budget, r.granted, r.projected] }))}
          />
        ))}
      </div>
      <CostGraphs
        items={data.scopes.flatMap((s) => s.items)}
        sources={data.scopes.flatMap((s) => s.financing.sources)}
      />
    </>
  );
}

function Section({ id, data }: { id: string; data: SuperOverview }) {
  const { scopes } = data;
  switch (id) {
    case 'projects':
      return <Totals title="By project" rows={data.projects} />;
    case 'companies':
      return <Totals title="By production company" rows={data.studios} />;
    case 'share':
      return (
        <>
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
        </>
      );
    case 'plan':
      return (
        <>
          {scopes
            .filter((s) => s.financing.sources.some((x) => x.dates.length))
            .map((s) => (
              <div key={`${s.project_uuid}${s.studio_id}`} className="org-xbox">
                <Text variant="accent">
                  {s.project_title} · {s.studio_name}
                </Text>
                <FinancingGantt sources={s.financing.sources} canDrag={false} />
              </div>
            ))}
        </>
      );
    case 'sources':
      return (
        <div className="org-cost-grid">
          <DataGrid
            ariaLabel="All money sources"
            columns={SOURCE_COLS}
            rows={scopes.flatMap((s) => s.financing.sources.map((x) => ({ ...x, ...label(s) })))}
            getRowId={(r) => String(r.id)}
            enableLayoutTools
          />
        </div>
      );
    case 'items':
      return (
        <div className="org-cost-grid">
          <DataGrid
            ariaLabel="All costs"
            columns={ITEM_COLS}
            rows={scopes.flatMap((s) =>
              s.items.map((i) => ({
                ...i,
                ...label(s),
                tags: i.tags.join(', '),
                paid: i.paid ? 'Yes' : 'No',
              })),
            )}
            getRowId={(r) => String(r.id)}
            enableLayoutTools
          />
        </div>
      );
    default:
      return <Graphs data={data} />;
  }
}

/** Executive Cost: every project, with an index on the left. */
export function ExecutiveCostPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const [params, setParams] = useSearchParams();
  const section = params.get('section') ?? 'graphs';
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
  return (
    <MainShell theme={theme} onToggleTheme={onToggleTheme} statusText="Cost of all projects">
      <div className="org-sidenav-shell">
        <SideNav<string>
          ariaLabel="Cost index"
          activeId={section}
          onSelect={(id) => setParams({ section: id }, { replace: true })}
          groups={INDEX}
        />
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
          {data &&
            (data.scopes.length === 0 ? (
              <Text variant="muted">
                No costs yet. Assign production companies to a project in its settings first.
              </Text>
            ) : (
              <Section id={section} data={data} />
            ))}
        </div>
      </div>
    </MainShell>
  );
}
