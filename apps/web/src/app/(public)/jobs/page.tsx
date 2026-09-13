import { Suspense } from 'react';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { JobsListView } from '@/features/public/jobs-list-view';

export default function JobsPage() {
  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-[1200px] space-y-4 px-4 py-8 sm:px-6">
          <Skeleton className="h-24" />
          <Skeleton className="h-36" />
          <Skeleton className="h-36" />
        </div>
      }
    >
      <JobsListView />
    </Suspense>
  );
}
