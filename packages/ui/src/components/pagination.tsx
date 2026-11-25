import * as React from 'react';
import { cn } from 'cn';

import { Button } from '@hiresense/ui/components/button';
import { ChevronLeftIcon, ChevronRightIcon, MoreHorizontalIcon } from 'lucide-react';
const DEFAULT_PAGINATION_LABEL = 'pagination';
const DEFAULT_PREVIOUS_LABEL = 'Go to previous page';
const DEFAULT_NEXT_LABEL = 'Go to next page';
const DEFAULT_MORE_PAGES_LABEL = 'More pages';

function Pagination({
  className,
  label,
  ...props
}: React.ComponentProps<'nav'> & { label?: string }) {
  return (
    <nav
      role="navigation"
      aria-label={label ?? DEFAULT_PAGINATION_LABEL}
      data-slot="pagination"
      className={cn('mx-auto flex w-full justify-center', className)}
      {...props}
    />
  );
}

function PaginationContent({ className, ...props }: React.ComponentProps<'ul'>) {
  return (
    <ul
      data-slot="pagination-content"
      className={cn('flex items-center gap-0.5', className)}
      {...props}
    />
  );
}

function PaginationItem({ ...props }: React.ComponentProps<'li'>) {
  return <li data-slot="pagination-item" {...props} />;
}

type PaginationLinkProps = {
  isActive?: boolean;
} & Pick<React.ComponentProps<typeof Button>, 'size'> &
  React.ComponentProps<'a'>;

function PaginationLink({ className, isActive, size = 'icon', ...props }: PaginationLinkProps) {
  return (
    <Button
      variant={isActive ? 'outline' : 'ghost'}
      size={size}
      className={cn(className)}
      nativeButton={false}
      render={
        <a
          aria-current={isActive ? 'page' : undefined}
          data-slot="pagination-link"
          data-active={isActive}
          {...props}
        />
      }
    />
  );
}

function PaginationPrevious({
  className,
  text = 'Previous',
  ariaLabel,
  ...props
}: React.ComponentProps<typeof PaginationLink> & { text?: string; ariaLabel?: string }) {
  return (
    <PaginationLink
      aria-label={ariaLabel ?? DEFAULT_PREVIOUS_LABEL}
      size="default"
      className={cn('pl-1.5!', className)}
      {...props}
    >
      <ChevronLeftIcon data-icon="inline-start" />
      <span className="hidden sm:block">{text}</span>
    </PaginationLink>
  );
}

function PaginationNext({
  className,
  text = 'Next',
  ariaLabel,
  ...props
}: React.ComponentProps<typeof PaginationLink> & { text?: string; ariaLabel?: string }) {
  return (
    <PaginationLink
      aria-label={ariaLabel ?? DEFAULT_NEXT_LABEL}
      size="default"
      className={cn('pr-1.5!', className)}
      {...props}
    >
      <span className="hidden sm:block">{text}</span>
      <ChevronRightIcon data-icon="inline-end" />
    </PaginationLink>
  );
}

function PaginationEllipsis({
  className,
  moreLabel,
  ...props
}: React.ComponentProps<'span'> & { moreLabel?: string }) {
  return (
    <span
      aria-hidden
      data-slot="pagination-ellipsis"
      className={cn(
        "flex size-8 items-center justify-center [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <MoreHorizontalIcon />
      <span className="sr-only">{moreLabel ?? DEFAULT_MORE_PAGES_LABEL}</span>
    </span>
  );
}

export {
  Pagination,
  PaginationContent,
  PaginationEllipsis,
  PaginationItem,
  PaginationLink,
  PaginationNext,
  PaginationPrevious,
};
