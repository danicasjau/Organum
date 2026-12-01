import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Badge, Banner, Button, Spinner, Text, useToast } from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { cssColor, errorText, roleLabel, v04, type ProjectCard } from '../../lib/api/v04';
import { useAuthStore } from '../auth/authStore';
import { MainShell } from '../main/MainShell';
import { ColorDot } from './ShellExtras';
import { activateProject, useProjectCards, useProjectMode, type ProjectMode } from './projectMode';
import './project.css';

type Filter = 'active' | 'mine' | 'archived';

export function initials(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words.map((w) => w[0]) : [...(words[0] ?? '?')];
  return letters.slice(0, 2).join('').toUpperCase();
}

export function filterCards(cards: ReadonlyArray<ProjectCard>, filter: Filter): ProjectCard[] {
  if (filter === 'archived') return cards.filter((c) => c.status === 'archived');
  const active = cards.filter((c) => c.status === 'active');
  return filter === 'mine' ? active.filter((c) => c.is_member) : active;
}

function Card({ card, onOpen }: { card: ProjectCard; onOpen: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [drop, setDrop] = useState(false);
  const toast = useToast();
  const queryClient = useQueryClient();
  useCssVarRef(ref, '--dot', cssColor(card.color));
  const canCover = card.capabilities.includes('project.cover');
  const cover = v04.coverUrl(card);

  const upload = async (file: File | undefined) => {
    if (!file) return;
    try {
      await v04.uploadCover(card.uuid, file);
      await queryClient.invalidateQueries({ queryKey: ['projects', 'cards'] });
    } catch (err) {
      toast.push('danger', errorText(err));
    }
  };
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDrop(false);
    void upload(e.dataTransfer.files[0]);
  };

  return (
    <div
      ref={ref}
      className="org-xcard"
      data-ui="project-card"
      data-drop={drop ? 'true' : undefined}
      onDragOver={
        canCover
          ? (e) => {
              e.preventDefault();
              setDrop(true);
            }
          : undefined
      }
      onDragLeave={() => setDrop(false)}
      onDrop={canCover ? onDrop : undefined}
    >
      <button type="button" className="org-xcard__open" onClick={onOpen}>
        <span className="org-xcard__cover">
          {cover ? <img src={cover} alt="" /> : initials(card.title)}
        </span>
        <span className="org-xcard__body">
          <strong>{card.title}</strong>
          <span className="org-xpage__bar">
            <Badge tone="neutral">{roleLabel(card.my_role)}</Badge>
            {card.status === 'archived' && <Badge tone="warning">Archived</Badge>}
            {card.studios.map((s) => (
              <span key={s.studio_id} className="org-xpage__bar">
                <ColorDot color={s.color} />
                {s.name}
              </span>
            ))}
          </span>
        </span>
      </button>
      {canCover && (
        <div className="org-xcard__actions">
          <Button size="sm" onClick={() => input.current?.click()}>
            Cover image…
          </Button>
          <input
            ref={input}
            className="org-xfile-input"
            type="file"
            accept="image/*"
            tabIndex={-1}
            aria-label={`Cover image of ${card.title}`}
            onChange={(e) => {
              void upload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
      )}
    </div>
  );
}

export function ProjectsPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const isSuper = useAuthStore((s) => s.auth?.is_super ?? false);
  const hasProject = useAuthStore((s) => Boolean(s.auth?.project_uuid));
  const [filter, setFilter] = useState<Filter>(isSuper ? 'active' : 'mine');
  const { data, isLoading, error } = useProjectCards();
  const cards = filterCards(data ?? [], filter);

  const open = async (uuid: string) => {
    try {
      await activateProject(uuid);
      navigate('/entities');
    } catch (err) {
      toast.push('danger', errorText(err));
    }
  };

  const several = (mode: ProjectMode) => {
    useProjectMode.getState().setMode(mode);
    navigate('/tasks');
  };
  const filters: [Filter, string][] = [
    ['active', 'All active'],
    ['mine', 'My projects'],
    ['archived', 'Archived'],
  ];
  return (
    <MainShell theme={theme} onToggleTheme={onToggleTheme} statusText="Projects">
      <div className="org-xpage">
        <div className="org-xpage__bar" role="group" aria-label="Filter projects">
          {filters.map(([id, label]) => (
            <Button key={id} size="sm" pressed={filter === id} onClick={() => setFilter(id)}>
              {label}
            </Button>
          ))}
          <span className="org-xpage__grow" />
          <Button size="sm" disabled={!hasProject} onClick={() => several('mine')}>
            Tasks of all my projects
          </Button>
          {isSuper && (
            <Button size="sm" disabled={!hasProject} onClick={() => several('all')}>
              Tasks of all active projects
            </Button>
          )}
        </div>
        {error && <Banner severity="danger">{errorText(error)}</Banner>}
        {isLoading && <Spinner label="Loading projects" />}
        {!isLoading && !error && cards.length === 0 && (
          <Text variant="muted">
            {filter === 'archived'
              ? 'No archived projects.'
              : 'No projects here. Ask a producer to add you to one.'}
          </Text>
        )}
        <div className="org-xcards">
          {cards.map((c) => (
            <Card key={c.uuid} card={c} onOpen={() => void open(c.uuid)} />
          ))}
        </div>
      </div>
    </MainShell>
  );
}
