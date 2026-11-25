'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';

export function RouteError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('errors');

  useEffect(() => {
    console.error('Unhandled route error:', error);
  }, [error]);

  return (
    <Alert variant="destructive">
      <AlertTitle>{t('errorTitle')}</AlertTitle>
      <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
        <span>{t('errorDescription')}</span>
        <Button variant="outline" size="sm" onClick={() => reset()}>
          {t('tryAgain')}
        </Button>
      </AlertDescription>
    </Alert>
  );
}
