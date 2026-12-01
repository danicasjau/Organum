import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Badge, Button, Icon, TextField, useToast } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { cssColor, errorText, v04 } from '../../lib/api/v04';
import { useAuthStore } from '../auth/authStore';
import { activateProject, useActiveProject, useProjectCards, useProjectMode } from './projectMode';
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

/** Next to the ORGANUM title: the active project, or the aggregate mode. */
export function ShellProjectTitle() {
  const active = useActiveProject();
  const mode = useProjectMode((s) => s.mode);
  if (mode !== 'single') {
    const label = mode === 'all' ? 'All active projects' : 'All my projects';
    return <span className="org-project-chip">{label}</span>;
  }
  return active ? <ProjectChip title={active.title} color={active.color} /> : null;
}

function ProjectDropdown() {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isSuper = useAuthStore((s) => s.auth?.is_super ?? false);
  const { data: cards = [] } = useProjectCards();
  const active = useActiveProject();
  const { mode, setMode } = useProjectMode();
  const [query, setQuery] = useState('');
  const text = query.trim().toLowerCase();
  const shown = cards.filter(
    (c) => c.status === 'active' && c.title.toLowerCase().includes(text),
  );
  const pick = async (uuid: string) => {
    try {
      await activateProject(uuid);
      await queryClient.invalidateQueries();
    } catch (err) {
      toast.push('danger', errorText(err));
    }
  };
  return (
    <DropdownMenu.Root onOpenChange={() => setQuery('')}>
      <DropdownMenu.Trigger asChild>
        <Button size="sm" aria-label="Switch project">
          {mode === 'single' ? (active?.title ?? 'Project') : 'Several projects'}
          <Icon name="chevron-down" size="sm" />
        </Button>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content align="end" sideOffset={4} className="org-menu__content">
          <div className="org-project-search">
            <TextField
              aria-label="Search projects"
              placeholder="Search projects"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              // Keep Radix typeahead from stealing the typed letters.
              onKeyDown={(e) => e.stopPropagation()}
            />
          </div>
          {shown.map((c) => (
            <DropdownMenu.Item
              key={c.uuid}
              className="org-menu__item"
              onSelect={() => void pick(c.uuid)}
            >
              <span className="org-menu__label">
                <ColorDot color={c.color} />
                <span>{c.title}</span>
                {mode === 'single' && c.uuid === active?.uuid && <Icon name="check" size="sm" />}
              </span>
            </DropdownMenu.Item>
          ))}
          <DropdownMenu.Separator className="org-menu__sep" />
          <DropdownMenu.Item className="org-menu__item" onSelect={() => setMode('mine')}>
            <span className="org-menu__label">All my projects</span>
          </DropdownMenu.Item>
          {isSuper && (
            <DropdownMenu.Item className="org-menu__item" onSelect={() => setMode('all')}>
              <span className="org-menu__label">All active projects</span>
            </DropdownMenu.Item>
          )}
          <DropdownMenu.Separator className="org-menu__sep" />
          <DropdownMenu.Item className="org-menu__item" onSelect={() => navigate('/projects')}>
            <span className="org-menu__label">Back to projects</span>
          </DropdownMenu.Item>
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

function Bell() {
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

/** Next to the user menu. */
export function ShellActions() {
  return (
    <>
      <ProjectDropdown />
      <Bell />
    </>
  );
}
