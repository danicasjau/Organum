import type { ThemeMode } from '../../app/App';
import { useT } from '../../lib/i18n';
import { AuthenticatedShell } from '../auth/AuthenticatedShell';
import { useProjectStore } from '../project/projectStore';
import { ShareContent } from '../share/SharePage';
import { CostContent } from './CostPage';

interface PageProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
}

/** Topbar COST: the cost of the selected project only. */
export function ProjectCostPage({ theme, onToggleTheme }: PageProps) {
  const t = useT();
  const project = useProjectStore((s) => s.activeProjectUuid);
  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText={t('Cost')}>
      <div className="org-topbar-page">
        <CostContent key={project ?? ''} mode="project" />
      </div>
    </AuthenticatedShell>
  );
}

/** Topbar REVIEW LINKS. */
export function ProjectSharePage({ theme, onToggleTheme }: PageProps) {
  const t = useT();
  return (
    <AuthenticatedShell theme={theme} onToggleTheme={onToggleTheme} statusText={t('Review links')}>
      <div className="org-topbar-page">
        <ShareContent />
      </div>
    </AuthenticatedShell>
  );
}
