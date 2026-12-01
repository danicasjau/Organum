import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Badge, Banner, Select, Text, ViewSwitcher, useToast } from '../../components/ui';
import { errorText, v04, type CostScope } from '../../lib/api/v04';
import { AuthenticatedShell } from '../auth/AuthenticatedShell';
import { useProjectStore } from '../project/projectStore';
import '../project/project.css';
import { CashflowTab } from './CashflowTab';
import { ExportLinks, MultiSelect } from './CostControls';
import './cost.css';
import { FinancingTab, type Run } from './FinancingTab';
import { SavesTab } from './SavesTab';
import { SpendingTab } from './SpendingTab';

const TABS = [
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

export function CostPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const active = useProjectStore((s) => s.activeProjectUuid);
  const { data: scopes = [], error, isLoading } = useQuery({
    queryKey: ['cost', 'scopes'],
    queryFn: () => v04.costScopes(),
  });
  const projects = [...new Map(scopes.map((s) => [s.project_uuid, s.project_title]))];
  const wanted = params.get('project') ?? active;
  const project = projects.some(([id]) => id === wanted) ? wanted : (projects[0]?.[0] ?? null);
  const companies = scopes.filter((s) => s.project_uuid === project);
  // Default: every production company of the project that this person can see.
  const [picked, setPicked] = useState<string[]>([]);
  const shown = companies.filter((c) => picked.length === 0 || picked.includes(c.studio_id));
  const tab = params.get('tab') ?? 'financing';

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
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText="Cost Control">
      <div className="org-xpage">
        <div className="org-xpage__bar">
          <Select
            ariaLabel="Project"
            value={project ?? ''}
            options={projects.map(([value, label]) => ({ value, label }))}
            onChange={(v) => {
              setPicked([]);
              setParams({ project: v, tab });
            }}
          />
          <MultiSelect
            label="Companies"
            options={companies.map((c) => ({ value: c.studio_id, label: c.studio_name }))}
            value={picked}
            onChange={setPicked}
          />
          <ViewSwitcher
            ariaLabel="Cost Control tab"
            items={TABS}
            activeId={tab}
            onChange={(id) => setParams({ ...(project ? { project } : {}), tab: id })}
          />
        </div>
        {error && <Banner severity="danger">{errorText(error)}</Banner>}
        {!isLoading && !error && scopes.length === 0 && (
          <Text variant="muted">
            No production company is assigned to your projects. Admin or Executive Producer can add
            one in Project Settings, Studios.
          </Text>
        )}
        {shown.map((scope) => (
          <section
            key={`${scope.project_uuid}${scope.studio_id}${tab}`}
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
    </AuthenticatedShell>
  );
}
