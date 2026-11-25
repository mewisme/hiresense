'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { Button } from '@hiresense/ui/components/button';
import { PageEmptyState } from '@/components/page/page-empty-state';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('errors');

  useEffect(() => {
    console.error('Unhandled app error:', error);
  }, [error]);

  return (
    <div className="layout-container px-4 py-8 sm:px-6">
      <PageEmptyState title={t('errorTitle')} description={t('errorDescription')} />
      <div className="mt-4 flex justify-center gap-2">
        <Button onClick={() => reset()}>{t('tryAgain')}</Button>
        <Button nativeButton={false} variant="outline" render={<Link href="/" />}>
          {t('backToHome')}
        </Button>
      </div>
    </div>
  );
}
