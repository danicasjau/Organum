import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Avatar, Badge, Button, Icon, type IconName } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { apiClient } from '../../lib/api/client';
import { cssColor, v04 } from '../../lib/api/v04';
import { useT } from '../../lib/i18n';
import { useAuthStore } from '../auth/authStore';
import '../main/main.css';
import { useActiveProject, useProjectMode } from './projectMode';
import './project.css';

export function ColorDot({ color }: { color: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useCssVarRef(ref, '--dot', cssColor(color));
  return <span ref={ref} className="org-color-dot" aria-hidden="true" />;
}

export function ProjectChip({ title, color }: { title: string; color: string }) {
  return (
    <span className="org-project-chip">
      <ColorDot color={color} />
      {title}
    </span>
  );
}

/** Selected project in the topbar: pressing it goes back to the main panel. */
export function ProjectHomeLink() {
  const t = useT();
  const active = useActiveProject();
  const mode = useProjectMode((s) => s.mode);
  const several = t(mode === 'all' ? 'All active projects' : 'All my projects');
  return (
    <Link to="/projects" className="org-projectlink" title={t('Back to all projects')}>
      <Icon name="chevron-left" size="sm" />
      {mode === 'single' && active && <ColorDot color={active.color} />}
      <span className="org-projectlink__name">
        {mode === 'single' ? (active?.title ?? t('Projects')) : several}
      </span>
    </Link>
  );
}

export function NotificationBell() {
  const t = useT();
  const navigate = useNavigate();
  const account = useAuthStore((s) => s.auth?.account_id);
  const { data } = useQuery({
    queryKey: ['notifications', 'count', account],
    queryFn: () => v04.unreadCount(),
    refetchInterval: 30_000,
    enabled: Boolean(account),
  });
  const n = data?.count ?? 0;
  return (
    <Button
      size="sm"
      variant="icon"
      aria-label={n ? `Notifications (${n} unread)` : 'Notifications'}
      title={t('Notifications')}
      onClick={() => navigate('/notifications')}
    >
      <Icon name="bell" size="lg" />
      {n > 0 && <Badge tone="accent">{n > 99 ? '99+' : n}</Badge>}
    </Button>
  );
}

/** The signed-in person: opens the menu with My user, Documentation and GUI settings. */
export function ShellUser() {
  const auth = useAuthStore((s) => s.auth);
  const logout = useAuthStore((s) => s.logout);
  const navigate = useNavigate();
  const t = useT();
  if (!auth) return null;
  const { user } = auth;
  const item = (icon: IconName, label: string, run: () => void) => (
    <DropdownMenu.Item className="org-menu__item" onSelect={run}>
      <span className="org-menu__label">
        <Icon name={icon} size="md" />
        <span>{label}</span>
      </span>
    </DropdownMenu.Item>
  );
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>
        <button
          type="button"
          className="org-userlink"
          aria-label={`User menu: ${user.full_name}`}
          title={`${user.full_name} (${user.role_label})`}
        >
          <Avatar
            username={user.username}
            fullName={user.full_name}
            avatarUrl={
              user.avatar_file && auth.project_uuid
                ? `${apiClient.userAvatarUrl(user.id, auth.project_uuid)}?v=${encodeURIComponent(user.avatar_file)}`
                : null
            }
            size={24}
          />
          {user.full_name}
          <Icon name="chevron-down" size="sm" />
        </button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="org-menu__content">
          {auth.project_uuid && item('user', t('My user'), () => navigate('/me'))}
          {item('doc', t('Documentation'), () => navigate('/docs'))}
          {auth.project_uuid &&
            item('sliders', t('GUI settings'), () => navigate('/settings?section=appearance'))}
          <DropdownMenu.Separator className="org-menu__sep" />
          {item('log-out', t('Sign out'), () =>
            void logout().then(() => navigate('/login', { replace: true })),
          )}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}
