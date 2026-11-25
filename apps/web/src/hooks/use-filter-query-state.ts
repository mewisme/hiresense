'use client';

import { useQueryStates } from 'nuqs';
import type { UseQueryStatesKeysMap, UseQueryStatesReturn } from 'nuqs';

/**
 * Shared URL-synced filter state for list views.
 * Wrapper around nuqs `useQueryStates`; defaults are expressed per-parser
 * via `.withDefault(...)` so `null` always means "param absent".
 */
export function useFilterQueryState<Parsers extends UseQueryStatesKeysMap>(
  parsers: Parsers,
): UseQueryStatesReturn<Parsers> {
  return useQueryStates(parsers);
}
