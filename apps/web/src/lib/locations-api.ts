import { apiRequest } from '@/lib/api-client';

export interface LocationNodeDto {
  id: string;
  name: string;
  countryCode: string | null;
}

export interface LocationTreeNodeDto extends LocationNodeDto {
  children: LocationNodeDto[];
}

let treePromise: Promise<LocationTreeNodeDto[]> | null = null;

/** Provinces with their wards. Loaded once per page session and shared by every picker. */
export function loadLocationTree(): Promise<LocationTreeNodeDto[]> {
  if (!treePromise) {
    treePromise = apiRequest<{ items: LocationTreeNodeDto[] }>('/api/public/locations/tree')
      .then((result) => result.items)
      .catch((error: unknown) => {
        treePromise = null;
        throw error;
      });
  }
  return treePromise;
}
