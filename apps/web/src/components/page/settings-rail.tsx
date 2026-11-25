'use client';

import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { parseAsStringLiteral, useQueryState } from 'nuqs';
import { Tabs, TabsList, TabsTrigger } from '@hiresense/ui/components/tabs';

export interface SettingsRailSection<T extends string> {
  id: T;
  label: string;
  icon?: LucideIcon;
}

/** Current section kept in the `section` URL param (replace history). */
export function useSettingsSection<const T extends readonly [string, ...string[]]>(ids: T) {
  return useQueryState(
    'section',
    parseAsStringLiteral(ids).withDefault(ids[0]).withOptions({ history: 'replace' }),
  );
}

/**
 * Vertical section rail from `md`, scrollable tab row below. Callers render the
 * active section as `children`; one section visible at a time.
 */
export function SettingsRail<T extends string>({
  sections,
  value,
  onValueChange,
  children,
}: {
  sections: SettingsRailSection<T>[];
  value: T;
  onValueChange: (value: T) => void;
  children: ReactNode;
}) {
  return (
    <Tabs
      orientation="vertical"
      value={value}
      onValueChange={(next) => onValueChange(next as T)}
      className="gap-6 max-md:flex-col md:flex-row"
    >
      <TabsList
        variant="line"
        className="max-md:w-full max-md:flex-row! max-md:overflow-x-auto md:h-fit md:w-56 md:shrink-0 md:flex-col! md:items-stretch md:border-b-0"
      >
        {sections.map(({ id, label, icon: Icon }) => (
          <TabsTrigger key={id} value={id} className="max-md:flex-none md:justify-start md:pb-1">
            {Icon ? <Icon aria-hidden="true" /> : null}
            {label}
          </TabsTrigger>
        ))}
      </TabsList>
      <div className="flex min-w-0 max-w-3xl flex-1 flex-col gap-6">{children}</div>
    </Tabs>
  );
}
