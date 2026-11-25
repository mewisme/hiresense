import Link from 'next/link';
import { getTranslations } from 'next-intl/server';
import { Button } from '@hiresense/ui/components/button';
import { PageEmptyState } from '@/components/page/page-empty-state';

export default async function NotFoundPage() {
  const t = await getTranslations('errors');
  return (
    <div className="layout-container px-4 py-8 sm:px-6">
      <PageEmptyState title={t('notFoundTitle')} description={t('notFoundDescription')} />
      <div className="mt-4 flex justify-center">
        <Button nativeButton={false} render={<Link href="/" />}>
          {t('backToHome')}
        </Button>
      </div>
    </div>
  );
}
