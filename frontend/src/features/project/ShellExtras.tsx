import { useQuery } from '@tanstack/react-query';
import { useRef } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { Avatar, Badge, Button, Icon } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { apiClient } from '../../lib/api/client';
import { cssColor, v04 } from '../../lib/api/v04';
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
  const active = useActiveProject();
  const mode = useProjectMode((s) => s.mode);
  const several = mode === 'all' ? 'All active projects' : 'All my projects';
  return (
    <Link to="/projects" className="org-projectlink" title="Back to all projects">
      {mode === 'single' && active && <ColorDot color={active.color} />}
      {mode === 'single' ? (active?.title ?? 'Projects') : several}
    </Link>
  );
}

export function NotificationBell() {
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
      title="Notifications"
      onClick={() => navigate('/notifications')}
    >
      <Icon name="bell" size="lg" />
      {n > 0 && <Badge tone="accent">{n > 99 ? '99+' : n}</Badge>}
    </Button>
  );
}

/** The signed-in person: opens /me. */
export function ShellUser() {
  const auth = useAuthStore((s) => s.auth);
  if (!auth) return null;
  const { user } = auth;
  return (
    <NavLink to="/me" className="org-userlink" title={`${user.full_name} (${user.role_label})`}>
      <Avatar
        username={user.username}
        fullName={user.full_name}
        avatarUrl={
          user.avatar_file
            ? `${apiClient.userAvatarUrl(user.id, auth.project_uuid)}?v=${encodeURIComponent(user.avatar_file)}`
            : null
        }
        size={24}
      />
      {user.full_name}
    </NavLink>
  );
}
