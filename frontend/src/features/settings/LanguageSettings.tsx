import { Panel, SegmentedControl, Text, useToast } from '../../components/ui';
import { errorText, v04, type Language } from '../../lib/api/v04';
import { LANGUAGES, useI18n, useT } from '../../lib/i18n';

/** Settings > GUI > Language: saved for the account, so it follows the person to any device. */
export function LanguageSettings() {
  const t = useT();
  const toast = useToast();
  const lang = useI18n((s) => s.lang);
  const choose = async (next: Language) => {
    const before = lang;
    useI18n.getState().setLang(next);
    try {
      await v04.putLanguage(next);
    } catch (e) {
      useI18n.getState().setLang(before);
      toast.push('danger', errorText(e));
    }
  };
  return (
    <div className="org-settings__content">
      <Panel title={t('Language')}>
        <div className="org-xform">
          <Text>{t('Language')}</Text>
          <SegmentedControl<Language>
            ariaLabel={t('Language')}
            value={lang}
            onChange={(v) => void choose(v)}
            options={LANGUAGES.map((l) => ({ value: l.id, label: `${l.short} · ${l.label}` }))}
          />
        </div>
        <Text size="sm" variant="muted">
          {t('Language of the interface, for your account on every device.')}
        </Text>
      </Panel>
    </div>
  );
}
