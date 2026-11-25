'use client';

import { useEffect, useState } from 'react';
import { loadLocationTree } from '@/lib/locations-api';

/** Display name of a location public ID (e.g. for a filter chip); null until resolved. */
export function useLocationName(id: string | null | undefined): string | null {
  const [resolved, setResolved] = useState<{ id: string; name: string | null } | null>(null);
  useEffect(() => {
    if (!id) return;
    let active = true;
    loadLocationTree()
      .then((tree) => {
        for (const province of tree) {
          const match =
            province.id === id ? province : province.children.find((ward) => ward.id === id);
          if (match) return match.name;
        }
        return null;
      })
      .catch(() => null)
      .then((name) => {
        if (active) setResolved({ id, name });
      });
    return () => {
      active = false;
    };
  }, [id]);
  return id && resolved?.id === id ? resolved.name : null;
}
