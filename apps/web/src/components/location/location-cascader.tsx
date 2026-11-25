'use client';

import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { MapPin } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import { cn } from '@hiresense/ui/lib/utils';
import {
  Cascader,
  CascaderContent,
  CascaderEmpty,
  CascaderList,
  CascaderPanel,
  CascaderStatus,
  CascaderTrigger,
} from '@/components/reui/cascader/cascader';
import { CascaderFooter } from '@/components/reui/cascader/cascader-footer';
import { CascaderItems } from '@/components/reui/cascader/cascader-item';
import { CascaderInput, CascaderNav, CascaderValue } from '@/components/reui/cascader/cascader-nav';
import type { CascaderNode } from '@/components/reui/cascader/cascader-types';
import { loadLocationTree, type LocationNodeDto } from '@/lib/locations-api';

export interface LocationSelection {
  /** Public ID of the chosen province or ward; empty string when cleared. */
  id: string;
  /** Province, then ward when a ward was chosen. */
  path: string[];
  /** ISO country code of the chosen location, null for places abroad or when cleared. */
  countryCode: string | null;
}

/** Accent- and case-insensitive text so "ha noi" finds "Hà Nội". */
function foldVietnamese(value: string): string {
  return value.normalize('NFD').replace(/\p{M}/gu, '').replace(/đ/g, 'd').toLocaleLowerCase();
}

function matchesLocation(node: CascaderNode<LocationNodeDto>, query: string): boolean {
  return foldVietnamese(node.label).includes(foldVietnamese(query));
}

const NO_ITEMS: CascaderNode<LocationNodeDto>[] = [];

function toNode(item: LocationNodeDto): CascaderNode<LocationNodeDto> {
  return { value: item.id, label: item.name, data: item };
}

/**
 * Searchable popover that picks a province or a ward from the `locations` table.
 * Provinces expand inline into their wards; pressing any row selects it.
 */
export function LocationCascader({
  value,
  onChange,
  placeholder,
  ariaLabel,
  id,
  className,
  disabled,
  invalid,
  clearable = true,
}: {
  value: string;
  onChange: (selection: LocationSelection) => void;
  placeholder?: string;
  ariaLabel: string;
  id?: string;
  className?: string;
  disabled?: boolean;
  invalid?: boolean;
  clearable?: boolean;
}) {
  const t = useTranslations('common.locationCascader');

  const [items, setItems] = useState(NO_ITEMS);
  const [loadFailed, setLoadFailed] = useState(false);

  useEffect(() => {
    let active = true;
    loadLocationTree()
      .then((tree) => {
        if (!active) return;
        setItems(
          tree.map((province) => ({
            ...toNode(province),
            children: province.children.map(toNode),
          })),
        );
      })
      .catch(() => {
        if (active) setLoadFailed(true);
      });
    return () => {
      active = false;
    };
  }, []);

  const labels = useMemo(
    () => ({
      search: t('search'),
      empty: loadFailed ? t('error') : t('empty'),
      rootLevel: t('rootLevel'),
      panelLabel: t('panelLabel'),
      pathSeparator: t('pathSeparator'),
      itemCount: (count: number) => t('itemCount', { count }),
    }),
    [loadFailed, t],
  );

  const actions = useMemo(
    () =>
      clearable && value
        ? [
            {
              value: 'clear',
              label: t('clear'),
              onSelect: () => onChange({ id: '', path: [], countryCode: null }),
            },
          ]
        : undefined,
    [clearable, onChange, t, value],
  );

  return (
    <Cascader
      items={items}
      mode="tree"
      selectable="any"
      filter={matchesLocation}
      value={value}
      onValueChange={(next, details) =>
        onChange({
          id: next,
          path: details.path.map((item) => item.label),
          countryCode: details.node?.data?.countryCode ?? null,
        })
      }
      labels={labels}
      actions={actions}
      disabled={disabled}
      invalid={invalid}
      id={id}
    >
      <CascaderTrigger
        aria-label={ariaLabel}
        render={
          <Button
            type="button"
            variant="outline"
            className={cn(
              'h-10 w-full justify-start gap-2 bg-background px-3 font-normal',
              className,
            )}
          />
        }
      >
        <MapPin className="size-4 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate text-left">
          <CascaderValue placeholder={placeholder ?? t('placeholder')} />
        </span>
      </CascaderTrigger>
      <CascaderContent className="w-(--anchor-width) min-w-72">
        <CascaderPanel>
          <CascaderNav>
            <CascaderInput />
          </CascaderNav>
          <CascaderEmpty />
          <CascaderList>
            <CascaderItems />
          </CascaderList>
          <CascaderStatus />
          {actions ? <CascaderFooter /> : null}
        </CascaderPanel>
      </CascaderContent>
    </Cascader>
  );
}
