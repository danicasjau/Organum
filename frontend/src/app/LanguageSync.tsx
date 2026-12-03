import { useEffect } from 'react';
import { selectReadyAuth, useAuthStore } from '../features/auth/authStore';
import { v04 } from '../lib/api/v04';
import { useI18n } from '../lib/i18n';

/** Loads the language saved for the signed-in account (Settings > GUI > Language). */
export function LanguageSync() {
  const account = useAuthStore((s) => selectReadyAuth(s)?.account_id);
  useEffect(() => {
    document.documentElement.lang = useI18n.getState().lang;
  }, []);
  useEffect(() => {
    if (!account) return;
    let live = true;
    v04
      .language()
      .then((r) => {
        if (live && r.language) useI18n.getState().setLang(r.language);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [account]);
  return null;
}
