import type { ReactNode } from 'react';
import { cn } from '@hiresense/ui/lib/utils';

export function PageHeader({
  title,
  description,
  action,
  children,
  serif = false,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
  children?: ReactNode;
  /** Display serif for candidate/public/auth surfaces; recruiter and admin stay sans. */
  serif?: boolean;
}) {
  return (
    <div className="mb-6 flex flex-col gap-4">
      <div className="flex flex-col items-stretch gap-3 lg:flex-row lg:items-start lg:justify-between lg:gap-6">
        <div className="flex min-w-0 flex-col gap-1">
          <h1
            className={cn(
              'text-foreground',
              serif ? 'text-display text-2xl sm:text-3xl' : 'text-xl font-semibold tracking-tight',
            )}
          >
            {title}
          </h1>
          {description ? (
            <p className="max-w-3xl text-sm leading-relaxed text-muted-foreground">{description}</p>
          ) : null}
        </div>
        {action ? (
          <div className="flex max-w-full flex-wrap items-center gap-2">{action}</div>
        ) : null}
      </div>
      {children}
    </div>
  );
}
