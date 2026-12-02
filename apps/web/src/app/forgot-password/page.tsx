import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';
import { getTranslations } from 'next-intl/server';
import { BriefcaseBusiness } from 'lucide-react';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { LocaleDropdown } from '@/components/locale-switcher';
import { ForgotPasswordView } from '@/features/auth/forgot-password-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.auth.forgotPassword');
  return { title: t('title'), description: t('description') };
}

export default async function ForgotPasswordPage() {
  const t = await getTranslations('common');
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-background p-6 md:p-10">
      <div className="absolute right-4 top-16 md:right-6">
        <LocaleDropdown />
      </div>
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Link href="/" className="flex items-center gap-2 self-center font-medium">
          <span className="flex size-8 items-center justify-center rounded-lg bg-brand text-primary-foreground">
            <BriefcaseBusiness className="size-4" />
          </span>
          {t('brand')}
        </Link>
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <ForgotPasswordView />
        </Suspense>
      </div>
    </main>
  );
}
