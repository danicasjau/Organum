import { useQueryClient } from '@tanstack/react-query';
import { Navigate, useLocation, useSearchParams } from 'react-router-dom';
import type { ThemeMode } from '../../app/App';
import { Select, SideNav, useToast } from '../../components/ui';
import { errorText } from '../../lib/api/v04';
import { AuthenticatedShell } from '../auth/AuthenticatedShell';
import { useAuthStore } from '../auth/authStore';
import '../main/main.css';
import { activateProject, useActiveProject, useProjectCards } from '../project/projectMode';
import { useT } from '../../lib/i18n';
import { SettingsSectionBody } from './SettingsSectionBody';
import { resolveSection, settingsSectionMovedTo, visiblePanels } from './settingsSections';

const GROUPS = ['Organization', 'Project', 'Application'] as const;

/** Single settings view: few panels on the left, the sections of each one as tabs. */
export function SettingsPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const t = useT();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { search } = useLocation();
  const [params, setParams] = useSearchParams();
  const auth = useAuthStore((s) => s.auth);
  const { data: cards = [] } = useProjectCards();
  const active = useActiveProject();
  const panels = visiblePanels({
    isSuper: auth?.is_super ?? false,
    isAdmin: auth?.user.role_name === 'admin',
    isClient: auth?.user.role_name === 'client',
    capabilities: auth?.capabilities ?? [],
    permissions: auth?.permissions ?? {},
  });
  const section = resolveSection(
    params.get('section') ?? '',
    panels.flatMap((p) => p.sections),
  );
  const panel = panels.find((p) => p.sections.some((s) => s.id === section));
  const current = panel?.sections.find((s) => s.id === section);
  const select = (id: string) => setParams({ section: id });

  const moved = settingsSectionMovedTo(params.get('section') ?? '', search);
  const choose = async (uuid: string) => {
    try {
      // Settings of a project are always those of the active one, so permissions follow it too.
      await activateProject(uuid);
      await queryClient.invalidateQueries();
    } catch (e) {
      toast.push('danger', errorText(e));
    }
  };
  if (moved) return <Navigate to={moved} replace />;
  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText={t('Settings')}>
      <div className="org-sidenav-shell org-settings">
        <div className="org-setnav">
          <SideNav<string>
            ariaLabel={t('Settings panels')}
            activeId={panel?.id ?? ''}
            onSelect={(id) => {
              const first = panels.find((p) => p.id === id)?.sections[0];
              if (first) select(first.id);
            }}
            groups={GROUPS.map((g) => ({
              title: t(g),
              items: panels
                .filter((p) => p.group === g)
                .map((p) => ({ ...p, label: t(p.label) })),
            }))}
          />
        </div>
        <section className="org-setpanel" aria-label={panel?.label}>
          <header className="org-setpanel__head">
            <h1 className="org-setpanel__title">{t(panel?.label ?? '')}</h1>
            {(panel?.sections.length ?? 0) > 1 && (
              <nav className="org-setpanel__tabs" aria-label={`Sections of ${panel?.label}`}>
                {panel?.sections.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="org-setpanel__tab"
                    aria-current={s.id === section ? 'page' : undefined}
                    onClick={() => select(s.id)}
                  >
                    {t(s.label)}
                  </button>
                ))}
              </nav>
            )}
            <span className="org-xpage__grow" />
            {current?.project && (
              <div className="org-setpanel__project">
                <Select
                  ariaLabel={t('Selected project')}
                  value={active?.uuid ?? ''}
                  options={cards.map((c) => ({
                    value: c.uuid,
                    label: c.status === 'archived' ? `${c.title} (archived)` : c.title,
                  }))}
                  onChange={(uuid) => void choose(uuid)}
                />
              </div>
            )}
          </header>
          <SettingsSectionBody section={section} />
        </section>
      </div>
    </AuthenticatedShell>
  );
}
