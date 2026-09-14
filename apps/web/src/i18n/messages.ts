import en from '@/i18n/messages/en.json';
import vi from '@/i18n/messages/vi.json';
import type { Locale } from '@/i18n/config';

export const messages = { vi, en } satisfies Record<Locale, typeof vi>;
export type AppMessages = typeof vi;
