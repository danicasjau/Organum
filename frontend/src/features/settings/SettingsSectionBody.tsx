import { Spinner } from '../../components/ui';
import { StudiosContent } from '../main/StudiosPage';
import { useActiveProject } from '../project/projectMode';
import { GlobalSections, ProjectSections } from '../project/ProjectSettingsPage';
import { AccountsSection } from '../users/AccountsSection';
import { UsersContent } from '../users/UsersPage';
import { EmailSettings } from './EmailSettings';
import { GuiSettings } from './GuiSettings';
import { LanguageSettings } from './LanguageSettings';
import { EntityTypesSettings } from './ProjectRulesSettings';
import { SettingsContent } from './SettingsDialog';
import { CreditsSettings } from './CreditsSettings';

/** The body of one settings section (Settings page, and the studio settings of Studios). */
export function SettingsSectionBody({ section }: { section: string }) {
  const card = useActiveProject();
  switch (section) {
    case 'accounts':
      return <AccountsSection />;
    case 'studios':
      return <StudiosContent />;
    case 'appearance':
      return (
        <>
          <LanguageSettings />
          <GuiSettings />
        </>
      );
    case 'entity_types':
      return <EntityTypesSettings />;
    case 'all_projects':
    case 'applications':
    case 'detection':
      return <SettingsContent section={section} />;
    case 'email':
      return <EmailSettings />;
    case 'credits':
      return <CreditsSettings />;
    case 'capabilities':
    case 'audit_all':
      return (
        <div className="org-xpage">
          <GlobalSections section={section} />
        </div>
      );
    case 'general':
    case 'project_studios':
    case 'paths':
    case 'members':
      return card ? (
        <div className="org-xpage">
          <ProjectSections card={card} section={section} />
        </div>
      ) : (
        <Spinner label="Loading project" />
      );
    default:
      return <UsersContent section={section} />;
  }
}
