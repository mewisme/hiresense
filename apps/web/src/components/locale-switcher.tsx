'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { Check, Languages } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@hiresense/ui/components/dropdown-menu';
import { localeCookieName, type Locale } from '@/i18n/config';

function useLocalePreference() {
  const locale = useLocale();
  const router = useRouter();

  function setLocale(nextLocale: Locale) {
    if (nextLocale === locale) return;
    document.cookie = `${localeCookieName}=${nextLocale}; Path=/; Max-Age=31536000; SameSite=Lax`;
    router.refresh();
  }

  return { locale, setLocale };
}

function LocaleMenuItems() {
  const { locale, setLocale } = useLocalePreference();
  const t = useTranslations('common');
  return (
    <>
      <DropdownMenuItem onClick={() => setLocale('vi')}>
        <span>{t('vietnamese')}</span>
        {locale === 'vi' ? <Check className="ml-auto" /> : null}
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => setLocale('en')}>
        <span>{t('english')}</span>
        {locale === 'en' ? <Check className="ml-auto" /> : null}
      </DropdownMenuItem>
    </>
  );
}

export function LocaleSwitcher() {
  const { locale, setLocale } = useLocalePreference();
  const t = useTranslations('common');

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

export function LocaleMenuSub() {
  const t = useTranslations('common');
  return (
    <DropdownMenuSub>
      <DropdownMenuSubTrigger>
        <Languages />
        {t('language')}
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent>
        <LocaleMenuItems />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  );
}

export function LocaleDropdown() {
  const t = useTranslations('common');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={t('language')} />}
      >
        <Languages />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-36">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t('language')}</DropdownMenuLabel>
          <LocaleMenuItems />
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
