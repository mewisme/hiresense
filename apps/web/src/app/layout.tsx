import type { Metadata } from 'next';
import { Geist_Mono, Inter } from 'next/font/google';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { I18nProvider } from '@/components/i18n-provider';
import { ThemeProvider } from '@/components/theme-provider';
import { Toaster } from '@hiresense/ui/components/toast';
import { TooltipProvider } from '@hiresense/ui/components/tooltip';
import { cn } from '@hiresense/ui/lib/utils';
import '@hiresense/ui/globals.css';

const inter = Inter({
  subsets: ['latin'],
  variable: '--font-sans',
});

const fontMono = Geist_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
});

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.root');
  return {
    metadataBase: new URL('https://hiresense.life'),
    title: { default: 'HireSense', template: '%s | HireSense' },
    description: t('description'),
    alternates: { canonical: '/' },
  };
}

export default async function RootLayout({ children }: LayoutProps<'/'>) {
  const [locale, messages] = await Promise.all([getLocale(), getMessages()]);
  return (
    <html
      lang={locale}
      suppressHydrationWarning
      className={cn('h-full antialiased font-sans', inter.variable, fontMono.variable)}
    >
      <body className="flex min-h-full flex-col">
        <I18nProvider locale={locale} messages={messages}>
          <ThemeProvider>
            <TooltipProvider>
              <Toaster>{children}</Toaster>
            </TooltipProvider>
          </ThemeProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
