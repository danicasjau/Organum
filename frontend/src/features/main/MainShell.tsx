import { NavLink, useNavigate } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Button, Icon, StatusBar, StatusBarSegment } from '../../components/ui';
import { useT } from '../../lib/i18n';
import { useAuthStore } from '../auth/authStore';
import { useProjectMode, type ProjectMode } from '../project/projectMode';
import { NotificationBell, ShellUser } from '../project/ShellExtras';
import './main.css';

/** Who may open the Cost of all projects: what each person sees there depends on their studio. */
export function canSeeCosts(auth: { is_super?: boolean; capabilities?: string[] } | null): boolean {
  return Boolean(auth && (auth.is_super || auth.capabilities?.includes('cost.view')));
}

/** "Tasks" of the main panel: the tasks of every project the person works on, together. */
function useOpenTasks() {
  const navigate = useNavigate();
  return (mode: ProjectMode) => {
    useProjectMode.getState().setMode(mode);
    navigate('/tasks');
  };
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
  const openTasks = useOpenTasks();
  const hasProject = Boolean(auth?.project_uuid);
  return (
    <div className="org-shell" data-ui="main-shell" data-zone={zone}>
      <header className="org-mainbar">
        <span className="org-mainbar__side" />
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
      <nav className="org-mainnav" aria-label={t('Main panels')}>
        <NavLink to="/projects" className="org-mainbar__tab">
          {t('Projects')}
        </NavLink>
        {hasProject && (
          <button
            type="button"
            className="org-mainbar__tab"
            title={t('Tasks of all my projects')}
            onClick={() => openTasks('mine')}
          >
            {t('Tasks')}
          </button>
        )}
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
        {hasProject && auth?.is_super && (
          <>
            <span className="org-mainnav__grow" />
            <button
              type="button"
              className="org-mainbar__tab"
              title={t('Tasks of all active projects')}
              onClick={() => openTasks('all')}
            >
              {t('Tasks of all active projects')}
            </button>
          </>
        )}
      </nav>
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
