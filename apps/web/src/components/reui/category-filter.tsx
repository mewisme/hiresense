'use client';

import type { LucideIcon } from 'lucide-react';
import { Badge } from '@hiresense/ui/components/badge';
import { ToggleGroup, ToggleGroupItem } from '@hiresense/ui/components/toggle-group';
import { IconTile } from '@/components/reui/icon-tile';
import { cn } from '@hiresense/ui/lib/utils';

export type CategoryOption = {
  value: string;
  label: string;
  count?: number;
  icon?: LucideIcon;
  variant?: 'default' | 'outline' | 'secondary' | 'destructive';
};

type CategoryFilterProps = {
  options: CategoryOption[];
  value: string;
  onChange: (v: string) => void;
  ariaLabel: string;
  size?: 'sm' | 'default' | 'lg';
  orientation?: 'horizontal' | 'grid' | 'vertical';
  className?: string;
};

const ALL_VALUE = '__all';
const toGroup = (v: string) => (v === '' ? ALL_VALUE : v);
const fromGroup = (v: string) => (v === ALL_VALUE ? '' : v);

export function CategoryFilter({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'default',
  orientation = 'horizontal',
  className,
}: CategoryFilterProps) {
  if (!options.length) return null;
  const active = value || options[0]?.value || '';

  if (orientation === 'vertical') {
    return (
      <ToggleGroup
        multiple={false}
        value={[toGroup(active)]}
        onValueChange={(next) => {
          if (next.length) onChange(fromGroup(next[0]));
        }}
        size={size}
        aria-label={ariaLabel}
        orientation="vertical"
        className={cn('flex flex-col w-full items-stretch gap-1', className)}
      >
        {options.map((opt) => {
          const Icon = opt.icon;
          return (
            <ToggleGroupItem
              key={opt.value}
              value={toGroup(opt.value)}
              variant="default"
              className={cn(
                'group flex w-full items-center justify-between h-9 px-3 text-left font-normal transition-colors rounded-lg',
                'hover:bg-muted/80',
                'data-[state=on]:bg-primary-soft data-[state=on]:text-primary data-[state=on]:border-primary/20 data-[state=on]:font-medium',
              )}
            >
              <span className="flex min-w-0 items-center gap-2.5 truncate">
                {Icon ? (
                  <Icon className="size-4 shrink-0 text-muted-foreground group-data-[state=on]:text-primary transition-colors" />
                ) : null}
                <span className="truncate">{opt.label}</span>
              </span>
              {opt.count != null ? (
                <Badge
                  variant={opt.variant ?? 'secondary'}
                  className="ml-2 shrink-0 text-xs font-mono group-data-[state=on]:bg-primary/15 group-data-[state=on]:text-primary"
                >
                  {opt.count}
                </Badge>
              ) : null}
            </ToggleGroupItem>
          );
        })}
      </ToggleGroup>
    );
  }

  const grid = orientation === 'grid';

  return (
    <ToggleGroup
      multiple={false}
      value={[toGroup(active)]}
      onValueChange={(next) => {
        if (next.length) onChange(fromGroup(next[0]));
      }}
      size={size}
      aria-label={ariaLabel}
      className={cn(
        grid ? 'grid w-full grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4' : 'flex-wrap',
        className,
      )}
    >
      {options.map((opt) => {
        const Icon = opt.icon;
        if (grid) {
          return (
            <ToggleGroupItem
              key={opt.value}
              value={toGroup(opt.value)}
              variant="outline"
              className="h-auto flex-col gap-1.5 rounded-xl px-3 py-3"
            >
              {Icon ? (
                <IconTile variant="soft" size="sm">
                  <Icon className="size-4" />
                </IconTile>
              ) : null}
              <span className="w-full truncate text-xs font-medium">{opt.label}</span>
              {opt.count != null ? (
                <Badge variant={opt.variant ?? 'secondary'} className="text-xs">
                  {opt.count}
                </Badge>
              ) : null}
            </ToggleGroupItem>
          );
        }
        return (
          <ToggleGroupItem
            key={opt.value}
            value={toGroup(opt.value)}
            variant="outline"
            className="max-w-full"
          >
            {Icon ? <Icon className="size-4 shrink-0" /> : null}
            <span className="min-w-0 truncate">{opt.label}</span>
            {opt.count != null ? (
              <Badge variant={opt.variant ?? 'secondary'} className="text-xs">
                {opt.count}
              </Badge>
            ) : null}
          </ToggleGroupItem>
        );
      })}
    </ToggleGroup>
  );
}
