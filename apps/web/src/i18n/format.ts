import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { FALLBACK_LANGUAGE, INTL_LOCALE, isAppLanguage } from './index';

export interface Formatters {
  /** e.g. "15 Dec 2026, 2:05 pm" in the active language. */
  dateTime: (iso: string) => string;
  /** e.g. "15 Dec 2026". */
  date: (iso: string) => string;
}

/** Date formatters for the active language. Invalid input is returned unchanged. */
export function useFormatters(): Formatters {
  const { i18n } = useTranslation();
  const language = isAppLanguage(i18n.resolvedLanguage) ? i18n.resolvedLanguage : FALLBACK_LANGUAGE;

  return useMemo(() => {
    const locale = INTL_LOCALE[language];
    const dateTime = new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' });
    const date = new Intl.DateTimeFormat(locale, { dateStyle: 'medium' });
    const format = (formatter: Intl.DateTimeFormat, iso: string): string => {
      const value = new Date(iso);
      return Number.isNaN(value.getTime()) ? iso : formatter.format(value);
    };
    return {
      dateTime: (iso) => format(dateTime, iso),
      date: (iso) => format(date, iso),
    };
  }, [language]);
}
