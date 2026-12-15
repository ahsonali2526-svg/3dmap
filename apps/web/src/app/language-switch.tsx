import { LanguagesIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { FALLBACK_LANGUAGE, isAppLanguage, type AppLanguage } from '@/i18n';

/** Each language's own name, in its own script, so it is readable whatever the current language. */
const NATIVE_NAME: Record<AppLanguage, string> = {
  en: 'English',
  ur: 'اردو',
};

/** Compact form for phones narrower than 400px, where the top bar has no room for the full name. */
const SHORT_NAME: Record<AppLanguage, string> = {
  en: 'EN',
  ur: 'اردو',
};

const OTHER: Record<AppLanguage, AppLanguage> = { en: 'ur', ur: 'en' };

/**
 * Switches between English and Urdu. i18next persists the choice and the
 * `languageChanged` listener in `@/i18n` updates `<html lang dir>`.
 */
function LanguageSwitch({ className }: { className?: string }) {
  const { t, i18n } = useTranslation();
  const current = isAppLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : FALLBACK_LANGUAGE;
  const target = OTHER[current];

  return (
    <Button
      variant="ghost"
      size="sm"
      className={className}
      aria-label={t('language.switchTo', { language: t(`language.${target}`) })}
      onClick={() => {
        void i18n.changeLanguage(target);
      }}
    >
      <LanguagesIcon aria-hidden="true" />
      <span lang={target} dir={i18n.dir(target)} className="leading-none max-[399px]:hidden">
        {NATIVE_NAME[target]}
      </span>
      <span aria-hidden="true" className="leading-none min-[400px]:hidden">
        {SHORT_NAME[target]}
      </span>
    </Button>
  );
}

export { LanguageSwitch };
