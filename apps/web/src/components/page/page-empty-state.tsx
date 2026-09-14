import type { ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from '@hiresense/ui/components/empty';
import { cn } from '@hiresense/ui/lib/utils';

export function PageEmptyState({
  title,
  description,
  icon,
  children,
  className,
}: {
  title: string;
  description: ReactNode;
  icon?: ReactNode;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <Empty className={cn('min-h-72 border bg-card', className)}>
      <EmptyHeader>
        <EmptyMedia variant="icon">{icon ?? <CircleAlert />}</EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  );
}
