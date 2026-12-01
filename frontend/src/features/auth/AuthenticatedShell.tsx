import type { ReactNode } from 'react';
import type { ThemeMode } from '../../app/App';
import { useWorkspacePanels } from '../../app/useWorkspacePanels';
import { AppShell, StatusBar, StatusBarSegment } from '../../components/ui';
import { MainShell } from '../main/MainShell';
import { NotificationBell, ProjectHomeLink, ShellUser } from '../project/ShellExtras';
import { useAuthStore } from './authStore';

/** Project view: entities, tasks, settings and the signed-in user of the selected project. */
export function AuthenticatedShell({
  theme,
  onToggleTheme,
  statusText = 'Ready',
  statusBar,
  children,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
  statusText?: string;
  statusBar?: ReactNode;
  children: ReactNode;
}) {
  const auth = useAuthStore((s) => s.auth);
  const panels = useWorkspacePanels();
  if (!auth?.project_uuid) {
    return (
      <MainShell theme={theme} onToggleTheme={onToggleTheme} statusText={statusText}>
        {children}
      </MainShell>
    );
  }
  return (
    <AppShell
      zone="project"
      menus={[]}
      panels={panels}
      brandExtra={<ProjectHomeLink />}
      actions={<NotificationBell />}
      userSlot={<ShellUser />}
      theme={theme}
      onToggleTheme={onToggleTheme}
      statusBar={
        statusBar ?? (
          <StatusBar>
            <StatusBarSegment>{statusText}</StatusBarSegment>
            <StatusBarSegment>{`${auth.user.username} (${auth.user.role_label})`}</StatusBarSegment>
            <StatusBarSegment>Project: {auth.project_status}</StatusBarSegment>
          </StatusBar>
        )
      }
    >
      {children}
    </AppShell>
  );
}
