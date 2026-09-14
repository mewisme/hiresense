import Link from 'next/link';
import { Suspense } from 'react';
import { BriefcaseBusiness } from 'lucide-react';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { LocaleDropdown } from '@/components/locale-switcher';
import { VerifyEmailView } from '@/features/auth/verify-email-view';

export default function VerifyEmailPage() {
  return (
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-muted p-6 md:p-10">
      <div className="absolute right-4 top-16 md:right-6">
        <LocaleDropdown />
      </div>
      <div className="flex w-full max-w-sm flex-col gap-6">
        <Link href="/" className="flex items-center gap-2 self-center font-medium">
          <span className="flex size-7 items-center justify-center rounded-md bg-primary text-primary-foreground">
            <BriefcaseBusiness className="size-4" />
          </span>
          HireSense
        </Link>
        <Suspense fallback={<Skeleton className="h-64 w-full" />}>
          <VerifyEmailView />
        </Suspense>
      </div>
    </main>
  );
}
