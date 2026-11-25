'use client';

import { useEffect, type ReactNode } from 'react';
import { createTranslator, NextIntlClientProvider, type Locale, type Messages } from 'next-intl';
import { defaultTimeZone } from '@/i18n/config';
import { setErrorTranslator } from '@/i18n/error-registry';

export function I18nProvider({
  children,
  locale,
  messages,
}: {
  children: ReactNode;
  locale: Locale;
  messages: Messages;
}) {
  useEffect(() => {
    const translator = createTranslator({ locale, messages });
    setErrorTranslator((key, values) => translator(key, values));
    return () => setErrorTranslator(null);
  }, [locale, messages]);

  return (
    <NextIntlClientProvider locale={locale} messages={messages} timeZone={defaultTimeZone}>
      {children}
    </NextIntlClientProvider>
  );
}
