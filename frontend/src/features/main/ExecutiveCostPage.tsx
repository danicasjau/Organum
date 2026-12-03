import type { ThemeMode } from '../../app/App';
import { useT } from '../../lib/i18n';
import { CostContent } from '../cost/CostPage';
import '../cost/cost.css';
import '../project/project.css';
import { MainShell } from './MainShell';

/** Main panel > Cost: the same tabs as the cost of a project, grouped by production company.
 * Which companies appear depends on the person: their home company and any company granted to
 * them, or every company for Admin and Executive Producer. */
export function ExecutiveCostPage({
  theme,
  onToggleTheme,
}: {
  theme: ThemeMode;
  onToggleTheme: () => void;
}) {
  const t = useT();
  return (
    <MainShell theme={theme} onToggleTheme={onToggleTheme} statusText={t('Cost')} zone="cost">
      <CostContent mode="companies" />
    </MainShell>
  );
}
