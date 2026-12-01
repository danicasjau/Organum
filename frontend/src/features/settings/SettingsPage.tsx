import { useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Select, SideNav, Spinner, Text, useToast } from '../../components/ui';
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
import { SettingsContent } from './SettingsDialog';
import { resolveSection, visibleSections } from './settingsSections';

const GENERAL = ['People', 'Projects', 'General'] as const;

function Content({
  section,
  theme,
  onToggleTheme,
}: {
  section: string;
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const card = useActiveProject();
  switch (section) {
    case 'accounts':
      return <AccountsSection />;
    case 'studios':
      return <StudiosContent />;
    case 'all_projects':
    case 'departments':
    case 'applications':
    case 'detection':
    case 'appearance':
      return <SettingsContent section={section} theme={theme} onToggleTheme={onToggleTheme} />;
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

/** Single settings panel: people, all projects, general options, and one selected project. */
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
  const shown = visibleSections({
    isSuper: auth?.is_super ?? false,
    isAdmin: auth?.user.role_name === 'admin',
    isClient: auth?.user.role_name === 'client',
    capabilities: auth?.capabilities ?? [],
    permissions: auth?.permissions ?? {},
  });
  const section = resolveSection(params.get('section') ?? '', shown);
  const select = (id: string) => setParams({ section: id });
  const items = (group: string) => shown.filter((s) => s.group === group);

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
            ariaLabel="Settings sections"
            activeId={section}
            onSelect={select}
            groups={GENERAL.map((g) => ({ title: g, items: items(g) }))}
          />
          {items('Project').length > 0 && (
            <>
              <div className="org-setnav__project">
                <Text variant="accent">Selected project</Text>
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
              <SideNav<string>
                ariaLabel="Project settings sections"
                activeId={section}
                onSelect={select}
                groups={[{ title: active?.title ?? 'Project', items: items('Project') }]}
              />
            </>
          )}
        </div>
        <Content section={section} theme={theme} onToggleTheme={onToggleTheme} />
      </div>
    </AuthenticatedShell>
  );
}
