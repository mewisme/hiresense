'use client';

import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Button } from '@hiresense/ui/components/button';
import { PageEmptyState } from '@/components/page/page-empty-state';

/** Empty region state; offers "clear filters" when a filter is narrowing the list. */
export function AdminEmpty({
  title,
  description,
  icon,
  onClearFilters,
}: {
  title: string;
  description?: string;
  icon?: ReactNode;
  onClearFilters?: () => void;
}) {
  const t = useTranslations('admin');
  return (
    <PageEmptyState title={title} description={description} icon={icon}>
      {onClearFilters ? (
        <Button variant="outline" size="sm" onClick={onClearFilters}>
          {t('clearFilters')}
        </Button>
      ) : null}
    </PageEmptyState>
  );
}
