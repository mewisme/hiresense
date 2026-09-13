'use client';

import type { FormEvent } from 'react';
import { useState } from 'react';
import { MapPin, Search } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@hiresense/ui/components/input-group';

export function PublicJobSearchForm({
  initialQuery = '',
  initialLocation = '',
  onSubmit,
  submitLabel = 'Search jobs',
}: {
  initialQuery?: string;
  initialLocation?: string;
  onSubmit: (query: string, location: string) => void;
  submitLabel?: string;
}) {
  const [query, setQuery] = useState(initialQuery);
  const [location, setLocation] = useState(initialLocation);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(query, location);
  }

  return (
    <form
      onSubmit={submit}
      className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(220px,0.55fr)_auto]"
    >
      <InputGroup className="h-10 bg-background">
        <InputGroupAddon>
          <Search />
        </InputGroupAddon>
        <InputGroupInput
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Job title, company, or keyword"
          aria-label="Search jobs"
        />
      </InputGroup>
      <InputGroup className="h-10 bg-background">
        <InputGroupAddon>
          <MapPin />
        </InputGroupAddon>
        <InputGroupInput
          value={location}
          onChange={(event) => setLocation(event.target.value)}
          placeholder="Location"
          aria-label="Location"
        />
      </InputGroup>
      <Button type="submit" className="h-10 px-5">
        <Search />
        {submitLabel}
      </Button>
    </form>
  );
}
