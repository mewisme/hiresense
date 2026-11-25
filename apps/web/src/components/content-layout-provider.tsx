'use client';

import * as React from 'react';

export type ContentLayout = 'fluid' | 'contained';

const STORAGE_KEY = 'hiresense.content-layout';
const DEFAULT_LAYOUT: ContentLayout = 'fluid';

interface ContentLayoutContextValue {
  layout: ContentLayout;
  setLayout: (layout: ContentLayout) => void;
  isFluid: boolean;
  toggleLayout: () => void;
}

const ContentLayoutContext = React.createContext<ContentLayoutContextValue>({
  layout: DEFAULT_LAYOUT,
  setLayout: () => undefined,
  isFluid: true,
  toggleLayout: () => undefined,
});

// In-memory value keeps the layout working when storage is blocked.
let memoryLayout: ContentLayout | null = null;
const layoutListeners = new Set<() => void>();

function readLayout(): ContentLayout {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored === 'fluid' || stored === 'contained') return stored;
  } catch {
    // Storage can be blocked; use the in-memory value below.
  }
  return memoryLayout ?? DEFAULT_LAYOUT;
}

function subscribeToLayout(listener: () => void) {
  layoutListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === STORAGE_KEY) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    layoutListeners.delete(listener);
    window.removeEventListener('storage', onStorage);
  };
}

function readServerLayout(): ContentLayout {
  return DEFAULT_LAYOUT;
}

function writeLayout(next: ContentLayout) {
  memoryLayout = next;
  try {
    localStorage.setItem(STORAGE_KEY, next);
    document.cookie = `hiresense_content_layout=${next};path=/;max-age=31536000;SameSite=Lax`;
  } catch {
    // Storage/cookies can be blocked; the in-memory value still applies.
  }
  layoutListeners.forEach((listener) => listener());
}

export function ContentLayoutProvider({ children }: { children: React.ReactNode }) {
  const layout = React.useSyncExternalStore(subscribeToLayout, readLayout, readServerLayout);

  // Public pages (outside the app shell) read this attribute via CSS.
  React.useEffect(() => {
    document.documentElement.dataset.contentLayout = layout;
  }, [layout]);

  const toggleLayout = React.useCallback(() => {
    writeLayout(layout === 'fluid' ? 'contained' : 'fluid');
  }, [layout]);

  const value = React.useMemo(
    () => ({
      layout,
      setLayout: writeLayout,
      isFluid: layout === 'fluid',
      toggleLayout,
    }),
    [layout, toggleLayout],
  );

  return <ContentLayoutContext.Provider value={value}>{children}</ContentLayoutContext.Provider>;
}

export function useContentLayout() {
  return React.useContext(ContentLayoutContext);
}
