import { useQueryClient } from '@tanstack/react-query';
import { useRef, useState, type DragEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { useGui } from '../../app/guiPrefs';
import {
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  Icon,
  MenuButton,
  SearchField,
  SegmentedControl,
  Spinner,
  Text,
  useToast,
  type MenuEntry,
} from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import { cssColor, errorText, roleLabel, v04, type ProjectCard } from '../../lib/api/v04';
import { useAuthStore } from '../auth/authStore';
import { MainShell } from '../main/MainShell';
import { NewProjectDialog } from './NewProjectDialog';
import { filterCards, type ProjectFilter } from './projectFilter';
import { useMarked, useProjectMarks } from './projectMarks';
import { activateProject, useProjectCards, useProjectMode, type ProjectMode } from './projectMode';
import { ColorDot } from './ShellExtras';
import './project.css';

export function initials(title: string): string {
  const words = title.trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? words.map((w) => w[0]) : [...(words[0] ?? '?')];
  return letters.slice(0, 2).join('').toUpperCase();
}

interface CardProps {
  card: ProjectCard;
  layout: 'grid' | 'list';
  starred: boolean;
  hidden: boolean;
  isSuper: boolean;
  onOpen: () => void;
  onStar: () => void;
  onHide: () => void;
  onArchive: () => void;
  onSettings: () => void;
}

function Studios({ card }: { card: ProjectCard }) {
  return card.studios.map((s) => (
    <span key={s.studio_id} className="org-xpage__bar">
      <ColorDot color={s.color} />
      {s.name}
    </span>
  ));
}

function Card({
  card,
  layout,
  starred,
  hidden,
  isSuper,
  onOpen,
  onStar,
  onHide,
  onArchive,
  onSettings,
}: CardProps) {
  const ref = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [drop, setDrop] = useState(false);
  const toast = useToast();
  const queryClient = useQueryClient();
  useCssVarRef(ref, '--dot', cssColor(card.color));
  const canCover = card.capabilities.includes('project.cover');
  const cover = v04.coverUrl(card);
  const archived = card.status === 'archived';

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

  const menu: MenuEntry[] = [
    { id: 'open', label: 'Open', onSelect: onOpen },
    { id: 'star', label: starred ? 'Remove star' : 'Star', onSelect: onStar },
    { id: 'hide', label: hidden ? 'Show again' : 'Hide', onSelect: onHide },
    ...(canCover
      ? [{ id: 'cover', label: 'Cover image…', onSelect: () => input.current?.click() }]
      : []),
    ...(isSuper
      ? [
          { id: 'sep', label: '', separator: true },
          { id: 'settings', label: 'Project settings', onSelect: onSettings },
          { id: 'archive', label: archived ? 'Restore from archive' : 'Archive…', onSelect: onArchive },
        ]
      : []),
  ];

  const badges = (
    <span className="org-xpage__bar">
      <Badge tone="neutral">{roleLabel(card.my_role)}</Badge>
      {archived && <Badge tone="warning">Archived</Badge>}
      {layout === 'list' && <Studios card={card} />}
    </span>
  );

  return (
    <div
      ref={ref}
      className="org-xcard"
      data-ui="project-card"
      data-layout={layout}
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
          {layout === 'grid' && (
            <span className="org-xcard__info">
              <span className="org-xcard__desc">{card.description || 'No description yet.'}</span>
              <Studios card={card} />
              <span>
                {roleLabel(card.my_role)}
                {card.is_member ? ' · member' : ' · not a member'}
              </span>
              <span>{archived ? 'Archived (read-only)' : 'Active'}</span>
              {card.path && <span className="org-xcard__path">{card.path}</span>}
            </span>
          )}
        </span>
        <span className="org-xcard__body">
          <strong className="org-xcard__title">{card.title}</strong>
          {badges}
          {layout === 'list' && card.description && (
            <Text variant="muted">{card.description}</Text>
          )}
        </span>
      </button>
      <div className="org-xcard__tools">
        <Button
          size="sm"
          variant="icon"
          pressed={starred}
          aria-label={`Star ${card.title}`}
          title={starred ? 'Remove star' : 'Star'}
          onClick={onStar}
        >
          <Icon name={starred ? 'star-filled' : 'star'} size="sm" />
        </Button>
        <MenuButton label={`Options of ${card.title}`} items={menu} />
      </div>
      {canCover && (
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
      )}
    </div>
  );
}

const EMPTY_TEXT: Record<ProjectFilter, string> = {
  active: 'No active projects.',
  mine: 'No projects here. Ask a producer to add you to one.',
  starred: 'No starred projects. Use the star of a project to keep it here.',
  archived: 'No archived projects.',
  hidden: 'No hidden projects.',
};

export function ProjectsPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const navigate = useNavigate();
  const toast = useToast();
  const queryClient = useQueryClient();
  const isSuper = useAuthStore((s) => s.auth?.is_super ?? false);
  const account = useAuthStore((s) => s.auth?.account_id ?? '');
  const hasProject = useAuthStore((s) => Boolean(s.auth?.project_uuid));
  const layout = useGui((s) => s.projectsLayout);
  const starred = useMarked(account, 'starred');
  const hidden = useMarked(account, 'hidden');
  const toggle = useProjectMarks((s) => s.toggle);
  const [filter, setFilter] = useState<ProjectFilter>(isSuper ? 'active' : 'mine');
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const [archiving, setArchiving] = useState<ProjectCard | null>(null);
  const { data = [], isLoading, error } = useProjectCards();
  const text = query.trim().toLowerCase();
  const cards = filterCards(data, filter, starred, hidden).filter((c) =>
    `${c.title} ${c.description} ${c.studios.map((s) => s.name).join(' ')}`.toLowerCase().includes(text),
  );
  const hiddenCount = data.filter((c) => hidden.includes(c.uuid)).length;

  const open = async (uuid: string, to = '/entities') => {
    try {
      await activateProject(uuid);
      navigate(to);
    } catch (err) {
      toast.push('danger', errorText(err));
    }
  };
  const setStatus = async (card: ProjectCard, status: ProjectCard['status']) => {
    try {
      await v04.patchProject(card.uuid, { status });
      await queryClient.invalidateQueries({ queryKey: ['projects'] });
      toast.push('success', status === 'archived' ? `Archived ${card.title}` : `Restored ${card.title}`);
    } catch (err) {
      toast.push('danger', errorText(err));
    }
  };

  const several = (mode: ProjectMode) => {
    useProjectMode.getState().setMode(mode);
    navigate('/tasks');
  };
  const filters: [ProjectFilter, string][] = [
    ['active', 'All active'],
    ['mine', 'My projects'],
    ['starred', 'Starred'],
    ['archived', 'Archived'],
    ['hidden', hiddenCount ? `Hidden (${hiddenCount})` : 'Hidden'],
  ];
  return (
    <MainShell theme={theme} onToggleTheme={onToggleTheme} statusText="Projects">
      <div className="org-xpage">
        <div className="org-xpage__bar">
          <div className="org-xpage__bar" role="group" aria-label="Filter projects">
            {filters.map(([id, label]) => (
              <Button key={id} size="sm" pressed={filter === id} onClick={() => setFilter(id)}>
                {label}
              </Button>
            ))}
          </div>
          <SearchField value={query} onChange={setQuery} placeholder="Find a project" ariaLabel="Find a project" />
          <span className="org-xpage__grow" />
          <Button size="sm" disabled={!hasProject} onClick={() => several('mine')}>
            Tasks of all my projects
          </Button>
          {isSuper && (
            <Button size="sm" disabled={!hasProject} onClick={() => several('all')}>
              Tasks of all active projects
            </Button>
          )}
          <SegmentedControl
            size="sm"
            ariaLabel="Projects layout"
            value={layout}
            onChange={(projectsLayout) => useGui.getState().set({ projectsLayout })}
            options={[
              { value: 'grid', label: 'Grid' },
              { value: 'list', label: 'List' },
            ]}
          />
          {isSuper && (
            <Button size="sm" variant="primary" onClick={() => setCreating(true)}>
              <Icon name="plus" size="sm" /> New project
            </Button>
          )}
        </div>
        {error && <Banner severity="danger">{errorText(error)}</Banner>}
        {isLoading && <Spinner label="Loading projects" />}
        {!isLoading && !error && cards.length === 0 && (
          <Text variant="muted">{text ? 'No project matches the search.' : EMPTY_TEXT[filter]}</Text>
        )}
        <div className="org-xcards" data-layout={layout}>
          {cards.map((c) => (
            <Card
              key={c.uuid}
              card={c}
              layout={layout}
              starred={starred.includes(c.uuid)}
              hidden={hidden.includes(c.uuid)}
              isSuper={isSuper}
              onOpen={() => void open(c.uuid)}
              onStar={() => toggle(account, 'starred', c.uuid)}
              onHide={() => toggle(account, 'hidden', c.uuid)}
              onArchive={() =>
                c.status === 'archived' ? void setStatus(c, 'active') : setArchiving(c)
              }
              onSettings={() => void open(c.uuid, '/settings?section=general')}
            />
          ))}
        </div>
      </div>
      {creating && <NewProjectDialog onClose={() => setCreating(false)} />}
      <ConfirmDialog
        open={archiving !== null}
        onOpenChange={(o) => !o && setArchiving(null)}
        title="Archive project"
        confirmLabel="Archive"
        onConfirm={async () => {
          if (archiving) await setStatus(archiving, 'archived');
        }}
      >
        <Text>
          {archiving?.title} becomes read-only for everyone except administrators. Nothing is
          deleted, and it can be restored from the Archived list.
        </Text>
      </ConfirmDialog>
    </MainShell>
  );
}
