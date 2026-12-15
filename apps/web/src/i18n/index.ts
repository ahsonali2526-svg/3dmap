import i18n from 'i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import ur from './locales/ur.json';

export const SUPPORTED_LANGUAGES = ['en', 'ur'] as const;

export type AppLanguage = (typeof SUPPORTED_LANGUAGES)[number];

export const FALLBACK_LANGUAGE: AppLanguage = 'en';

/** localStorage key of the chosen language. Also read by public/boot.js. */
export const LANGUAGE_STORAGE_KEY = 'pk3d-lang';

/** BCP 47 locale used for dates and numbers in each language. */
export const INTL_LOCALE: Record<AppLanguage, string> = {
  en: 'en-PK',
  ur: 'ur-PK',
};

export function isAppLanguage(value: unknown): value is AppLanguage {
  return typeof value === 'string' && (SUPPORTED_LANGUAGES as readonly string[]).includes(value);
}

/** The active language, narrowed to the ones this app ships. */
export function currentLanguage(): AppLanguage {
  const resolved = i18n.resolvedLanguage;
  return isAppLanguage(resolved) ? resolved : FALLBACK_LANGUAGE;
}

/** Keep `<html lang dir>` in step with the active language. */
function applyDocumentLanguage(language: string): void {
  const resolved = isAppLanguage(language) ? language : FALLBACK_LANGUAGE;
  const root = document.documentElement;
  root.lang = resolved;
  root.dir = i18n.dir(resolved);
}

i18n.on('languageChanged', applyDocumentLanguage);

// Resources are bundled, so initialisation completes synchronously
// (`initAsync: false`) and the first render already has its strings.
void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: {
      en: { translation: en },
      ur: { translation: ur },
    },
    // i18next 27 defaults `fallbackLng` to false and refuses language codes
    // that are not listed, so both are stated explicitly.
    fallbackLng: FALLBACK_LANGUAGE,
    supportedLngs: SUPPORTED_LANGUAGES,
    nonExplicitSupportedLngs: true,
    load: 'languageOnly',
    defaultNS: 'translation',
    initAsync: false,
    returnNull: false,
    interpolation: {
      // React already escapes rendered strings.
      escapeValue: false,
    },
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: LANGUAGE_STORAGE_KEY,
      caches: ['localStorage'],
    },
    react: {
      useSuspense: false,
    },
  });

applyDocumentLanguage(i18n.resolvedLanguage ?? FALLBACK_LANGUAGE);

export default i18n;
