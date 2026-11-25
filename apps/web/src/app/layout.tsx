import type { Metadata } from 'next';
import { Geist, Geist_Mono, Source_Serif_4 } from 'next/font/google';
import { getLocale, getMessages, getTranslations } from 'next-intl/server';
import { cookies } from 'next/headers';
import { NuqsAdapter } from 'nuqs/adapters/next/app';
import { I18nProvider } from '@/components/i18n-provider';
import { ThemeProvider } from '@/components/theme-provider';
import { ContentLayoutProvider } from '@/components/content-layout-provider';
import { RealtimeProvider } from '@/lib/realtime/provider';
import { Toaster } from '@hiresense/ui/components/toast';
import { TooltipProvider } from '@hiresense/ui/components/tooltip';
import { cn } from '@hiresense/ui/lib/utils';
import '@hiresense/ui/globals.css';

const fontSans = Geist({
  subsets: ['latin', 'vietnamese'],
  variable: '--font-sans',
});

const fontMono = Geist_Mono({
  subsets: ['latin', 'vietnamese'],
  variable: '--font-mono',
});

const fontSerif = Source_Serif_4({
  subsets: ['latin', 'latin-ext', 'vietnamese'],
  variable: '--font-source-serif',
  axes: ['opsz'],
  display: 'swap',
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
  const [locale, messages, cookieStore] = await Promise.all([
    getLocale(),
    getMessages(),
    cookies(),
  ]);
  const contentLayout =
    cookieStore.get('hiresense_content_layout')?.value === 'contained' ? 'contained' : 'fluid';
  return (
    <html
      lang={locale}
      suppressHydrationWarning
      data-content-layout={contentLayout}
      className={cn(
        'h-full antialiased font-sans',
        fontSans.variable,
        fontMono.variable,
        fontSerif.variable,
      )}
    >
      <body className="flex min-h-full flex-col">
        <I18nProvider locale={locale} messages={messages}>
          <RealtimeProvider>
            <ThemeProvider>
              <ContentLayoutProvider>
                <TooltipProvider>
                  <NuqsAdapter>
                    <Toaster>{children}</Toaster>
                  </NuqsAdapter>
                </TooltipProvider>
              </ContentLayoutProvider>
            </ThemeProvider>
          </RealtimeProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
