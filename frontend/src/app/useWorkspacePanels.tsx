import { useMemo } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { UnreadDot, type PanelTabItem } from '../components/ui';
import { useAuthStore } from '../features/auth/authStore';
import { useUnreadReviewCount } from '../features/reviews/reviewSeenStore';
import { useT } from '../lib/i18n';
import { getVisiblePanels } from './panels';

/** Top-level workspace tabs (ENTITIES / TASKS / SETTINGS) shared by every page shell. */
export function useWorkspacePanels(): PanelTabItem[] {
  const navigate = useNavigate();
  const location = useLocation();
  const permissions = useAuthStore((s) => s.auth?.permissions);
  const isClient = useAuthStore((s) => s.auth?.user.role_name === 'client');
  const isSuper = useAuthStore((s) => s.auth?.is_super ?? false);
  const capabilities = useAuthStore((s) => s.auth?.capabilities);
  const unread = useUnreadReviewCount();
  const t = useT();

  return useMemo(
    () =>
      getVisiblePanels(permissions, { isClient, isSuper, capabilities }).map((p) => {
        // '/cost' must not light up for '/costs'.
        const active = p.matches.some(
          (prefix) => location.pathname === prefix || location.pathname.startsWith(`${prefix}/`),
        ) || (p.id === 'entities' && location.pathname.startsWith('/viewer'));
        return {
          id: p.id,
          label: t(p.label),
          href: p.route,
          active,
          indicator:
            p.id === 'tasks' && unread > 0 ? (
              <UnreadDot label={`${unread} task(s) with unread reviews`} />
            ) : undefined,
          onClick: () => {
            if (!active || location.pathname !== p.route) navigate(p.route);
          },
        };
      }),
    [permissions, isClient, isSuper, capabilities, location.pathname, navigate, unread, t],
  );
}
