'use client';

import { useTranslations } from 'next-intl';

/**
 * Localized name of the language a CV document is written in
 * (`vi` | `en` | `mixed`); anything else reads as "not determined".
 */
export function useResumeLanguageLabel(): (code: string | null | undefined) => string {
  const t = useTranslations('resumeLanguage');
  return (code) => {
    switch (code) {
      case 'vi':
        return t('vi');
      case 'en':
        return t('en');
      case 'mixed':
        return t('mixed');
      default:
        return t('unknown');
    }
  };
}
