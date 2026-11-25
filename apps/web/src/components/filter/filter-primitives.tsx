'use client';

import { ListFilter } from 'lucide-react';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import { Select, SelectContent, SelectItem, SelectTrigger } from '@hiresense/ui/components/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@hiresense/ui/components/sheet';
import type { FormEvent, ReactNode } from 'react';

export interface QuickFilterOption {
  value: string;
  label: string;
  count?: number;
}

export function QuickFilterSelect({
  label,
  value,
  onChange,
  options,
  allLabel,
  ariaLabel,
  size = 'default',
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: QuickFilterOption[];
  allLabel: string;
  ariaLabel: string;
  size?: 'sm' | 'default';
}) {
  if (options.length === 0) return null;
  const active = value !== '';
  const current = options.find((option) => option.value === value);
  return (
    <Select
      value={active ? value : '__all__'}
      onValueChange={(next) => onChange(next == null || next === '__all__' ? '' : next)}
    >
      <SelectTrigger
        data-active={active}
        size={size}
        showIcon={false}
        className="w-auto rounded-full border-border bg-card px-3"
        aria-label={ariaLabel}
      >
        <span className="truncate text-muted-foreground">{label}</span>
        <span className="max-w-40 truncate font-medium text-foreground">
          {current ? current.label : allLabel}
        </span>
        {active ? <span className="size-1.5 shrink-0 rounded-full bg-brand" aria-hidden /> : null}
      </SelectTrigger>
      <SelectContent align="start">
        <SelectItem value="__all__">{allLabel}</SelectItem>
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value}>
            <span className="flex items-center gap-2">
              <span>{option.label}</span>
              {option.count != null ? (
                <Badge variant="secondary" className="text-xs">
                  {option.count}
                </Badge>
              ) : null}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function AdvancedFilterSheet({
  triggerLabel,
  activeCount,
  title,
  description,
  applyLabel,
  resetLabel,
  onApply,
  onReset,
  children,
}: {
  triggerLabel: string;
  activeCount: number;
  title: string;
  description: string;
  applyLabel: string;
  resetLabel: string;
  onApply: () => void;
  onReset: () => void;
  children: ReactNode;
}) {
  return (
    <Sheet>
      <SheetTrigger render={<Button variant="outline" />}>
        <ListFilter className="size-4" />
        {triggerLabel}
        {activeCount > 0 ? <Badge variant="secondary">{activeCount}</Badge> : null}
      </SheetTrigger>
      <SheetContent side="right" className="flex flex-col gap-0 p-0">
        <SheetHeader className="border-b px-4 pb-4 pt-4">
          <SheetTitle>{title}</SheetTitle>
          <SheetDescription>{description}</SheetDescription>
        </SheetHeader>
        <div className="flex-1 overflow-y-auto px-4 py-4">{children}</div>
        <SheetFooter className="flex-row items-center justify-between gap-2 border-t px-4 py-3">
          <Button type="button" variant="ghost" size="sm" onClick={onReset}>
            {resetLabel}
          </Button>
          <form
            onSubmit={(event: FormEvent) => {
              event.preventDefault();
              onApply();
            }}
          >
            <Button type="submit" size="sm">
              {applyLabel}
            </Button>
          </form>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}

export function FilterResultSummary({ text }: { text: string }) {
  return <p className="text-sm text-muted-foreground">{text}</p>;
}
