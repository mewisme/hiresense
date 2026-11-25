'use client';

import { useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronLeftIcon, ChevronRightIcon, MoreHorizontalIcon } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@hiresense/ui/components/button';
import { Input } from '@hiresense/ui/components/input';
import { Field, FieldLabel } from '@hiresense/ui/components/field';
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@hiresense/ui/components/popover';
import {
  Pagination,
  PaginationContent,
  PaginationItem,
  PaginationLink,
} from '@hiresense/ui/components/pagination';
import { useAppFormatters } from '@/i18n/use-app-formatters';

type PagePaginationProps = {
  page: number;
  totalPages: number;
  disabled?: boolean;
  className?: string;
} & (
  | { onPageChange: (page: number) => void; pageHref?: never }
  | { pageHref: (page: number) => string; onPageChange?: never }
);

/** Shared pagination with first/last pages, a bounded window and popover page jumps. */
export function PagePagination({
  page,
  totalPages,
  disabled = false,
  className,
  onPageChange,
  pageHref,
}: PagePaginationProps) {
  const t = useTranslations('common');
  const format = useAppFormatters();
  const router = useRouter();
  const inputId = useId();
  const [jumpOpen, setJumpOpen] = useState<'before' | 'after' | null>(null);
  const [pageInput, setPageInput] = useState('');
  const jumpPage = Number(pageInput);
  const validJump = Number.isInteger(jumpPage) && jumpPage >= 1 && jumpPage <= totalPages;
  if (totalPages <= 1) return null;

  const start = totalPages <= 7 ? 1 : page <= 4 ? 1 : Math.min(page - 1, totalPages - 4);
  const end = totalPages <= 7 || page >= totalPages - 3 ? totalPages : page <= 4 ? 5 : page + 1;
  const pages: Array<number | 'before' | 'after'> = [];
  if (start > 1) pages.push(1, 'before');
  for (let target = start; target <= end; target++) {
    pages.push(target);
  }
  if (pages[pages.length - 1] !== totalPages) pages.push('after', totalPages);

  function control(target: number, label: string, content: React.ReactNode, active = false) {
    const unavailable = disabled || target < 1 || target > totalPages;
    if (pageHref && !unavailable) {
      return (
        <PaginationLink href={pageHref(target)} isActive={active} aria-label={label}>
          {content}
        </PaginationLink>
      );
    }
    return (
      <Button
        type="button"
        size="icon"
        variant={active ? 'outline' : 'ghost'}
        disabled={unavailable}
        aria-label={label}
        aria-current={active ? 'page' : undefined}
        onClick={() => onPageChange?.(target)}
      >
        {content}
      </Button>
    );
  }

  return (
    <Pagination label={t('pagination')} className={className}>
      <PaginationContent className="flex-wrap justify-center">
        <PaginationItem>
          {control(page - 1, t('paginationPrev'), <ChevronLeftIcon aria-hidden="true" />)}
        </PaginationItem>
        {pages.map((target) => (
          <PaginationItem key={target}>
            {typeof target === 'number' ? (
              control(
                target,
                `${t('pagination')} ${format.number(target)}`,
                format.number(target),
                target === page,
              )
            ) : (
              <Popover
                open={jumpOpen === target}
                onOpenChange={(open) => {
                  setJumpOpen(open ? target : null);
                  if (open) setPageInput('');
                }}
              >
                <PopoverTrigger
                  disabled={disabled}
                  render={<Button type="button" size="icon" variant="ghost" />}
                  aria-label={t('paginationJump')}
                >
                  <MoreHorizontalIcon aria-hidden="true" />
                </PopoverTrigger>
                <PopoverContent side="top">
                  <PopoverHeader>
                    <PopoverTitle>{t('paginationJump')}</PopoverTitle>
                    <PopoverDescription>
                      {t('paginationJumpRange', { total: format.number(totalPages) })}
                    </PopoverDescription>
                  </PopoverHeader>
                  <form
                    className="flex items-end gap-2"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (disabled || !validJump) return;
                      setJumpOpen(null);
                      if (pageHref) router.push(pageHref(jumpPage));
                      else onPageChange?.(jumpPage);
                    }}
                  >
                    <Field>
                      <FieldLabel htmlFor={`${inputId}-${target}`}>
                        {t('paginationPageNumber')}
                      </FieldLabel>
                      <Input
                        id={`${inputId}-${target}`}
                        type="number"
                        inputMode="numeric"
                        min={1}
                        max={totalPages}
                        step={1}
                        required
                        autoFocus
                        value={pageInput}
                        onChange={(event) => setPageInput(event.target.value)}
                      />
                    </Field>
                    <Button type="submit" disabled={disabled || !validJump}>
                      {t('paginationGo')}
                    </Button>
                  </form>
                </PopoverContent>
              </Popover>
            )}
          </PaginationItem>
        ))}
        <PaginationItem>
          {control(page + 1, t('paginationNext'), <ChevronRightIcon aria-hidden="true" />)}
        </PaginationItem>
      </PaginationContent>
    </Pagination>
  );
}
