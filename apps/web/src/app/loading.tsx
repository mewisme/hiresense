import { Skeleton } from '@hiresense/ui/components/skeleton';

export default function LoadingPage() {
  return (
    <div className="layout-container flex flex-col gap-5 px-4 py-8 sm:px-6">
      <Skeleton className="h-10 w-64" />
      <Skeleton className="h-52" />
      <div className="grid gap-3 md:grid-cols-2">
        <Skeleton className="h-36" />
        <Skeleton className="h-36" />
      </div>
    </div>
  );
}
