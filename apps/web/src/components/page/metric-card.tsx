import type { ReactNode } from 'react';
import Link from 'next/link';
import type { LucideIcon } from 'lucide-react';
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
} from '@hiresense/ui/components/card';
import { cn } from '@hiresense/ui/lib/utils';

export function MetricCard({
  label,
  value,
  hint,
  caption,
  icon: Icon,
  href,
}: {
  label: string;
  value: ReactNode;
  /** Short status (badge/date) shown right of the value. */
  hint?: ReactNode;
  /** Longer sentence under the value; reserves three lines so cards stay equal height. */
  caption?: ReactNode;
  icon?: LucideIcon;
  href?: string;
}) {
  const card = (
    <Card size="sm" className={cn('h-full', href && 'transition-colors hover:bg-muted/50')}>
      <CardHeader>
        <CardDescription>{label}</CardDescription>
        {Icon ? (
          <CardAction>
            <Icon className="size-4 text-muted-foreground" aria-hidden="true" />
          </CardAction>
        ) : null}
      </CardHeader>
      <CardContent className="mt-auto flex flex-col gap-2">
        <div className="flex items-end justify-between gap-3">
          <div className="text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
          {hint ? (
            <div className="min-w-0 shrink truncate text-xs text-muted-foreground">{hint}</div>
          ) : null}
        </div>
        {caption ? (
          <p className="line-clamp-3 min-h-12 text-xs text-muted-foreground">{caption}</p>
        ) : null}
      </CardContent>
    </Card>
  );
  return href ? (
    <Link href={href} className="block h-full min-w-0">
      {card}
    </Link>
  ) : (
    card
  );
}
