import type { ReactNode } from 'react';

/** Detail pages: main content plus a 320px facts/actions aside (stacked below lg). */
export function RecordLayout({ main, aside }: { main: ReactNode; aside?: ReactNode }) {
  return (
    <div
      className={
        aside
          ? 'grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]'
          : 'grid grid-cols-1 gap-6'
      }
    >
      <div className="flex min-w-0 flex-col gap-6">{main}</div>
      {aside ? <div className="flex min-w-0 flex-col gap-6">{aside}</div> : null}
    </div>
  );
}
