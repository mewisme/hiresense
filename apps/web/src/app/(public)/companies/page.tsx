'use client';

import { Suspense } from 'react';
import { CompaniesListView } from '@/features/public/companies-list-view';

export default function CompaniesPage() {
  return (
    <Suspense fallback={null}>
      <CompaniesListView />
    </Suspense>
  );
}
