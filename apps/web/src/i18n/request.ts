import { cookies } from 'next/headers';
import { getRequestConfig } from 'next-intl/server';
import { defaultTimeZone, localeCookieName, resolveLocale } from '@/i18n/config';
import { messages } from '@/i18n/messages';

export default getRequestConfig(async () => {
  const locale = resolveLocale((await cookies()).get(localeCookieName)?.value);
  return { locale, messages: messages[locale], timeZone: defaultTimeZone };
});
