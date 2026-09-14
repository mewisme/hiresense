export const locales = ['vi', 'en'] as const;
export const defaultLocale = 'vi' as const;
export const localeCookieName = 'NEXT_LOCALE';
export const defaultTimeZone = 'UTC';

export type Locale = (typeof locales)[number];

export function isLocale(value: string | undefined): value is Locale {
  return locales.includes(value as Locale);
}

export function resolveLocale(value: string | undefined): Locale {
  return isLocale(value) ? value : defaultLocale;
}
