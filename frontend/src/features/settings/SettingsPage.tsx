import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Select, SideNav, Spinner, useToast } from '../../components/ui';
import { errorText } from '../../lib/api/v04';
import { AuthenticatedShell } from '../auth/AuthenticatedShell';
import { useAuthStore } from '../auth/authStore';
import { CostContent } from '../cost/CostPage';
import '../main/main.css';
import { StudiosContent } from '../main/StudiosPage';
import { activateProject, useActiveProject, useProjectCards } from '../project/projectMode';
import { GlobalSections, ProjectSections } from '../project/ProjectSettingsPage';
import { ShareContent } from '../share/SharePage';
import { AccountsSection } from '../users/AccountsSection';
import { UsersContent } from '../users/UsersPage';
import { GuiSettings } from './GuiSettings';
import { SettingsContent } from './SettingsDialog';
import { resolveSection, visiblePanels } from './settingsSections';

const GROUPS = ['Organization', 'Project', 'Application'] as const;

function Content({ section }: { section: string }) {
  const card = useActiveProject();
  switch (section) {
    case 'accounts':
      return <AccountsSection />;
    case 'studios':
      return <StudiosContent />;
    case 'appearance':
      return <GuiSettings />;
    case 'all_projects':
    case 'applications':
    case 'detection':
      return <SettingsContent section={section} />;
    case 'default_departments':
    case 'capabilities':
    case 'calendar':
    case 'email':
    case 'audit_all':
      return (
        <div className="org-xpage">
          <GlobalSections section={section} />
        </div>
      );
    case 'general':
    case 'project_studios':
    case 'paths':
    case 'members':
      return card ? (
        <div className="org-xpage">
          <ProjectSections card={card} section={section} />
        </div>
      ) : (
        <Spinner label="Loading project" />
      );
    case 'cost':
      return <CostContent key={card?.uuid} />;
    case 'share':
      return <ShareContent />;
    default:
      return <UsersContent section={section} />;
  }
}

/** Single settings view: few panels on the left, the sections of each one as tabs. */
export function SettingsPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const [params, setParams] = useSearchParams();
  const auth = useAuthStore((s) => s.auth);
  const { data: cards = [] } = useProjectCards();
  const active = useActiveProject();
  const panels = visiblePanels({
    isSuper: auth?.is_super ?? false,
    isAdmin: auth?.user.role_name === 'admin',
    isClient: auth?.user.role_name === 'client',
    capabilities: auth?.capabilities ?? [],
    permissions: auth?.permissions ?? {},
  });
  const section = resolveSection(
    params.get('section') ?? '',
    panels.flatMap((p) => p.sections),
  );
  const panel = panels.find((p) => p.sections.some((s) => s.id === section));
  const current = panel?.sections.find((s) => s.id === section);
  const select = (id: string) => setParams({ section: id });

  const choose = async (uuid: string) => {
    try {
      // Settings of a project are always those of the active one, so permissions follow it too.
      await activateProject(uuid);
      await queryClient.invalidateQueries();
    } catch (e) {
      toast.push('danger', errorText(e));
    }
  };
  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText="Settings">
      <div className="org-sidenav-shell org-settings">
        <div className="org-setnav">
          <SideNav<string>
            ariaLabel="Settings panels"
            activeId={panel?.id ?? ''}
            onSelect={(id) => {
              const first = panels.find((p) => p.id === id)?.sections[0];
              if (first) select(first.id);
            }}
            groups={GROUPS.map((g) => ({ title: g, items: panels.filter((p) => p.group === g) }))}
          />
        </div>
        <section className="org-setpanel" aria-label={panel?.label}>
          <header className="org-setpanel__head">
            <h1 className="org-setpanel__title">{panel?.label}</h1>
            {(panel?.sections.length ?? 0) > 1 && (
              <nav className="org-setpanel__tabs" aria-label={`Sections of ${panel?.label}`}>
                {panel?.sections.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="org-setpanel__tab"
                    aria-current={s.id === section ? 'page' : undefined}
                    onClick={() => select(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </nav>
            )}
            <span className="org-xpage__grow" />
            {current?.project && (
              <div className="org-setpanel__project">
                <Select
                  ariaLabel="Selected project"
                  value={active?.uuid ?? ''}
                  options={cards.map((c) => ({
                    value: c.uuid,
                    label: c.status === 'archived' ? `${c.title} (archived)` : c.title,
                  }))}
                  onChange={(uuid) => void choose(uuid)}
                />
              </div>
            )}
          </header>
          <Content section={section} />
        </section>
      </div>
    </AuthenticatedShell>
  );
}
