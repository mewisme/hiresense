'use client';

import type { FormEvent } from 'react';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Search } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@hiresense/ui/components/input-group';
import { LocationCascader } from '@/components/location/location-cascader';

export function PublicJobSearchForm({
  initialQuery = '',
  initialLocationId = '',
  onSubmit,
  submitLabel,
}: {
  initialQuery?: string;
  initialLocationId?: string;
  onSubmit: (query: string, locationId: string) => void;
  submitLabel?: string;
}) {
  const t = useTranslations('public.searchForm');
  const resolvedSubmitLabel = submitLabel ?? t('submit');
  const [query, setQuery] = useState(initialQuery);
  const [locationId, setLocationId] = useState(initialLocationId);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(query, locationId);
  }

  return (
    <form onSubmit={submit} className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <InputGroup className="flex-1">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t('queryPlaceholder')}
          aria-label={t('queryAriaLabel')}
        />
      </InputGroup>
      <LocationCascader
        value={locationId}
        onChange={(selection) => setLocationId(selection.id)}
        placeholder={t('locationPlaceholder')}
        ariaLabel={t('locationAriaLabel')}
        className="sm:w-60"
      />
      <Button type="submit">
        <Search />
        {resolvedSubmitLabel}
      </Button>
    </form>
  );
}
