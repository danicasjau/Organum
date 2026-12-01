import { NavLink, useNavigate } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Button, Icon, StatusBar, StatusBarSegment } from '../../components/ui';
import { useAuthStore } from '../auth/authStore';
import { NotificationBell, ShellUser } from '../project/ShellExtras';
import './main.css';

/** Main panel: Projects for everyone; Studios and Cost for Executive Producer and Admin. */
export function MainShell({
  theme,
  onToggleTheme,
  statusText,
  children,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
  statusText: string;
  children: React.ReactNode;
}) {
  const navigate = useNavigate();
  const auth = useAuthStore((s) => s.auth);
  const logout = useAuthStore((s) => s.logout);
  const panels = [
    { to: '/projects', label: 'Projects' },
    ...(auth?.is_super
      ? [
          { to: '/studios', label: 'Studios' },
          { to: '/costs', label: 'Cost' },
        ]
      : []),
  ];
  return (
    <div className="org-shell" data-ui="main-shell" data-zone="main">
      <header className="org-mainbar">
        <nav className="org-mainbar__nav" aria-label="Main panels">
          {panels.map((p) => (
            <NavLink key={p.to} to={p.to} className="org-mainbar__tab">
              {p.label}
            </NavLink>
          ))}
        </nav>
        <span className="org-mainbar__title">ORGANUM</span>
        <div className="org-mainbar__actions">
          <NotificationBell />
          <Button
            size="sm"
            variant="icon"
            aria-label="Toggle theme"
            title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}
            onClick={onToggleTheme}
          >
            <Icon name={theme === 'dark' ? 'sun' : 'moon'} size="lg" />
          </Button>
          {auth?.project_uuid && <ShellUser />}
          <Button
            size="sm"
            variant="icon"
            aria-label="Sign out"
            title="Sign out"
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
