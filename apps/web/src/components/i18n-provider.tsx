'use client';

import type { ReactNode } from 'react';
import { NextIntlClientProvider, type Locale, type Messages } from 'next-intl';
import { defaultTimeZone } from '@/i18n/config';

export function I18nProvider({
  children,
  locale,
  messages,
}: {
  children: ReactNode;
  locale: Locale;
  messages: Messages;
}) {
  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone={defaultTimeZone}>
      {children}
    </NextIntlClientProvider>
  );
}
