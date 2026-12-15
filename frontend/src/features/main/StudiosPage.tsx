import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  ConfirmDialog,
  Select,
  SideNav,
  Text,
  TextField,
  useToast,
} from '../../components/ui';
import { useCssVarRef } from '../../components/ui/_internal/useCssVar';
import {
  cssColor,
  errorText,
  roleLabel,
  STUDIO_KINDS,
  v04,
  type StudioKind,
  type StudioOut,
} from '../../lib/api/v04';
import { useT } from '../../lib/i18n';
import { useAuthStore } from '../auth/authStore';
import { SettingsSectionBody } from '../settings/SettingsSectionBody';
import { visibleSections } from '../settings/settingsSections';
import { ColorField } from '../project/ColorField';
import { useProjectCards } from '../project/projectMode';
import { initials } from '../project/ProjectsPage';
import '../project/project.css';
import { MainShell } from './MainShell';

type Run = (job: () => Promise<unknown>, done?: string) => Promise<boolean>;

function StudioCard({
  studio,
  projects,
  selected,
  onSelect,
}: {
  studio: StudioOut;
  projects: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const ref = useRef<HTMLButtonElement>(null);
  useCssVarRef(ref, '--dot', cssColor(studio.color));
  const logo = v04.studioLogoUrl(studio);
  return (
    <button
      ref={ref}
      type="button"
      className="org-studio"
      data-selected={selected ? 'true' : undefined}
      aria-pressed={selected}
      onClick={onSelect}
    >
      {logo ? (
        <img className="org-studio__logo" src={logo} alt="" />
      ) : (
        <span className="org-studio__initials" aria-hidden="true">
          {initials(studio.name)}
        </span>
      )}
      <strong>{studio.name}</strong>
      <Text variant="muted">{projects === 1 ? '1 project' : `${projects} projects`}</Text>
    </button>
  );
}

function StudioForm({
  studio,
  run,
  onDone,
}: {
  studio: StudioOut | null;
  run: Run;
  onDone: (id?: string) => void;
}) {
  const [name, setName] = useState(studio?.name ?? '');
  const [kind, setKind] = useState<StudioKind>(studio?.kind ?? 'internal');
  const [color, setColor] = useState(studio?.color ?? '--series-1');
  const [removing, setRemoving] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const { data: cards = [] } = useProjectCards();
  const { data: accounts = [] } = useQuery({ queryKey: ['accounts'], queryFn: () => v04.accounts() });
  const projects = cards.flatMap((c) =>
    c.studios.filter((s) => s.studio_id === studio?.id).map((s) => ({ card: c, share: s.share_pct })),
  );
  const people = accounts.filter((a) => studio && a.studio_id === studio.id);
  const save = async () => {
    let id = studio?.id;
    const ok = await run(async () => {
      if (studio) await v04.patchStudio(studio.id, name, kind, color);
      else id = (await v04.createStudio(name, kind, color)).id;
    }, 'Saved');
    if (ok) onDone(id);
  };
  return (
    <aside className="org-xbox" aria-label={studio ? `Studio ${studio.name}` : 'New studio'}>
      <div className="org-xform">
        <Text>Name</Text>
        <TextField aria-label="Studio name" value={name} onChange={(e) => setName(e.target.value)} />
        <Text>Kind</Text>
        <Select
          ariaLabel="Studio kind"
          value={kind}
          options={STUDIO_KINDS}
          onChange={(v) => setKind(v as StudioKind)}
        />
        <Text>Color</Text>
        <ColorField value={color} onChange={setColor} />
        {studio && (
          <>
            <Text>Logo</Text>
            <span>
              <Button size="sm" onClick={() => file.current?.click()}>
                Upload logo…
              </Button>
              <input
                ref={file}
                className="org-xfile-input"
                type="file"
                accept="image/*"
                tabIndex={-1}
                aria-label="Studio logo"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  e.target.value = '';
                  if (f) void run(() => v04.uploadStudioLogo(studio.id, f));
                }}
              />
            </span>
          </>
        )}
      </div>
      <div className="org-xpage__bar">
        <Button variant="primary" disabled={!name.trim()} onClick={() => void save()}>
          {studio ? 'Save' : 'Create studio'}
        </Button>
        {studio && (
          <Button variant="danger" onClick={() => setRemoving(true)}>
            Delete
          </Button>
        )}
      </div>
      {studio && (
        <>
          <Text variant="accent">Projects</Text>
          {projects.length === 0 && (
            <Text variant="muted">Not linked to any project. Projects link it from their Studios tab.</Text>
          )}
          {projects.map((p) => (
            <div key={p.card.uuid} className="org-xpage__bar">
              <Text>{p.card.title}</Text>
              <Badge tone="neutral">{p.share}%</Badge>
            </div>
          ))}
          <Text variant="accent">People</Text>
          {people.length === 0 && <Text variant="muted">Nobody has this home studio.</Text>}
          {people.map((a) => (
            <div key={a.id} className="org-xpage__bar">
              <Avatar username={a.username} fullName={a.display_name} avatarUrl={a.avatar_url} size={24} />
              <Text>{a.display_name}</Text>
              <Badge tone="neutral">{roleLabel(a.role)}</Badge>
            </div>
          ))}
        </>
      )}
      <ConfirmDialog
        open={removing}
        onOpenChange={setRemoving}
        title="Delete studio"
        onConfirm={async () => {
          if (studio && (await run(() => v04.deleteStudio(studio.id)))) onDone();
        }}
      >
        Delete {studio?.name}? People keep their account but lose this home studio. A studio
        still linked to a project must be unlinked there first.
      </ConfirmDialog>
    </aside>
  );
}

export function StudiosContent() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { data = [], error } = useQuery({ queryKey: ['studios'], queryFn: () => v04.studios() });
  const { data: cards = [] } = useProjectCards();
  // A project sends people here to create a studio (/studios?new=1): projects only link them.
  const [params] = useSearchParams();
  const [selected, setSelected] = useState<string | null>(params.get('new') ? 'new' : null);
  const run: Run = async (job, done) => {
    try {
      await job();
      await queryClient.invalidateQueries();
      if (done) toast.push('success', done);
      return true;
    } catch (e) {
      toast.push('danger', errorText(e));
      return false;
    }
  };
  const studio = data.find((s) => s.id === selected) ?? null;
  return (
    <div className="org-xpage">
      <div className="org-xpage__bar">
        <Button variant="primary" onClick={() => setSelected('new')}>
          New studio
        </Button>
      </div>
      {error && <Banner severity="danger">{errorText(error)}</Banner>}
      <div className={studio || selected === 'new' ? 'org-xpage__columns' : undefined}>
        <div className="org-studios">
          {data.map((s) => (
            <StudioCard
              key={s.id}
              studio={s}
              projects={cards.filter((c) => c.studios.some((x) => x.studio_id === s.id)).length}
              selected={s.id === selected}
              onSelect={() => setSelected(s.id)}
            />
          ))}
          {data.length === 0 && !error && <Text variant="muted">No studios yet.</Text>}
        </div>
        {(studio || selected === 'new') && (
          <StudioForm
            key={selected}
            studio={studio}
            run={run}
            onDone={(id) => setSelected(id ?? null)}
          />
        )}
      </div>
    </div>
  );
}

/** Settings that belong to the whole studio rather than to one project. */
const STUDIO_SETTINGS = [
  'accounts',
  'capabilities',
  'email',
  'audit_all',
] as const;

/** Main panel > Studios: the studios, with the studio-wide settings in the side bar. */
export function StudiosPage({ theme, onToggleTheme }: { theme: ThemeMode; onToggleTheme: () => void }) {
  const t = useT();
  const auth = useAuthStore((s) => s.auth);
  const [params, setParams] = useSearchParams();
  const shown = visibleSections({
    isSuper: auth?.is_super ?? false,
    isAdmin: auth?.user.role_name === 'admin',
    isClient: false,
    capabilities: auth?.capabilities ?? [],
    permissions: auth?.permissions ?? {},
  }).filter((s) => (STUDIO_SETTINGS as ReadonlyArray<string>).includes(s.id));
  const requested = params.get('section') ?? 'studios';
  const section = shown.some((s) => s.id === requested) ? requested : 'studios';
  const label = shown.find((s) => s.id === section)?.label ?? 'Studios';
  return (
    <MainShell theme={theme} onToggleTheme={onToggleTheme} statusText={t('Studios')}>
      <div className="org-sidenav-shell org-settings">
        <div className="org-setnav">
          <SideNav<string>
            ariaLabel={t('Studio settings')}
            activeId={section}
            onSelect={(id) => setParams(id === 'studios' ? {} : { section: id }, { replace: true })}
            groups={[
              { title: t('Studios'), items: [{ id: 'studios', label: t('Studios') }] },
              {
                title: t('Studio settings'),
                items: shown.map((s) => ({ id: s.id, label: t(s.label) })),
              },
            ]}
          />
        </div>
        <section className="org-setpanel" aria-label={t(label)}>
          <header className="org-setpanel__head">
            <h1 className="org-setpanel__title">{t(label)}</h1>
          </header>
          {section === 'studios' ? <StudiosContent /> : <SettingsSectionBody section={section} />}
        </section>
      </div>
    </MainShell>
  );
}
