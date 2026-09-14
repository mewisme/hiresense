'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Button } from '@hiresense/ui/components/button';
import { localeCookieName, type Locale } from '@/i18n/config';

export function LocaleSwitcher() {
  const locale = useLocale();
  const router = useRouter();
  const t = useTranslations('common');

  function setLocale(nextLocale: Locale) {
    if (nextLocale === locale) return;
    document.cookie = `${localeCookieName}=${nextLocale}; Path=/; Max-Age=31536000; SameSite=Lax`;
    router.refresh();
  }

  return (
    <div className="flex w-fit rounded-lg border p-1" role="group" aria-label={t('language')}>
      <Button
        type="button"
        size="sm"
        variant={locale === 'vi' ? 'secondary' : 'ghost'}
        onClick={() => setLocale('vi')}
        aria-pressed={locale === 'vi'}
      >
        {t('vietnamese')}
      </Button>
      <Button
        type="button"
        size="sm"
        variant={locale === 'en' ? 'secondary' : 'ghost'}
        onClick={() => setLocale('en')}
        aria-pressed={locale === 'en'}
      >
        {t('english')}
      </Button>
    </div>
  );
}
