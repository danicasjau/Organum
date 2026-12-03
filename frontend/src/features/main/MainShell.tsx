import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { NavLink, useNavigate } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Button, Icon, StatusBar, StatusBarSegment } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useAuthStore } from '../auth/authStore';
import { useProjectMode, type ProjectMode } from '../project/projectMode';
import { NotificationBell, ShellUser } from '../project/ShellExtras';
import './main.css';

/** Who may open the Cost of all projects: what each person sees there depends on their company. */
export function canSeeCosts(auth: { is_super?: boolean; capabilities?: string[] } | null): boolean {
  return Boolean(auth && (auth.is_super || auth.capabilities?.includes('cost.view')));
}

/** "Tasks" of the main panel: tasks of several projects at once. */
function TasksTab() {
  const t = useT();
  const navigate = useNavigate();
  const isSuper = useAuthStore((s) => s.auth?.is_super ?? false);
  const hasProject = useAuthStore((s) => Boolean(s.auth?.project_uuid));
  const open = (mode: ProjectMode) => {
    useProjectMode.getState().setMode(mode);
    navigate('/tasks');
  };
  if (!hasProject) return null;
  if (!isSuper) {
    return (
      <button
        type="button"
        className="org-mainbar__tab"
        title={t('Tasks of all my projects')}
        onClick={() => open('mine')}
      >
        {t('Tasks')}
      </button>
    );
  }
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button type="button" className="org-mainbar__tab">
          {t('Tasks')} <Icon name="chevron-down" size="sm" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="start" sideOffset={4} className="org-menu__content">
          {(
            [
              ['mine', 'Tasks of all my projects'],
              ['all', 'Tasks of all active projects'],
            ] as const
          ).map(([mode, label]) => (
            <DropdownMenu.Item key={mode} className="org-menu__item" onSelect={() => open(mode)}>
              <span className="org-menu__label">{t(label)}</span>
            </DropdownMenu.Item>
          ))}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

/** Main panel: Projects and Tasks for everyone; Studios for Admin and Executive Producer; Cost for
 * anyone with Cost Control. */
export function MainShell({
  theme,
  onToggleTheme,
  statusText,
  zone = 'main',
  children,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
  statusText: string;
  /** `cost` swaps the colour of the main panel (Cost of all projects). */
  zone?: 'main' | 'cost';
  children: React.ReactNode;
}) {
  const t = useT();
  const navigate = useNavigate();
  const auth = useAuthStore((s) => s.auth);
  const logout = useAuthStore((s) => s.logout);
  return (
    <div className="org-shell" data-ui="main-shell" data-zone={zone}>
      <header className="org-mainbar">
        <nav className="org-mainbar__nav" aria-label={t('Main panels')}>
          <NavLink to="/projects" className="org-mainbar__tab">
            {t('Projects')}
          </NavLink>
          <TasksTab />
          {auth?.is_super && (
            <NavLink to="/studios" className="org-mainbar__tab">
              {t('Studios')}
            </NavLink>
          )}
          {canSeeCosts(auth) && (
            <NavLink to="/costs" className="org-mainbar__tab">
              {t('Cost')}
            </NavLink>
          )}
        </nav>
        <span className="org-mainbar__title">ORGANUM</span>
        <div className="org-mainbar__actions">
          <NotificationBell />
          <Button
            size="sm"
            variant="icon"
            aria-label={t('Toggle theme')}
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            onClick={onToggleTheme}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size="lg" />
          </Button>
          <ShellUser />
          <Button
            size="sm"
            variant="icon"
            aria-label={t('Sign out')}
            title={t('Sign out')}
            onClick={() => void logout().then(() => navigate('/login', { replace: true }))}
          >
            <Icon name="log-out" size="lg" />
          </Button>
        </div>
      </header>
      <main className="org-shell__workspace">{children}</main>
      <StatusBar>
        <StatusBarSegment grow>{statusText}</StatusBarSegment>
        <StatusBarSegment>
          {auth ? `${auth.user.username} (${auth.user.role_label})` : 'Signed out'}
        </StatusBarSegment>
      </StatusBar>
    </div>
  );
}
