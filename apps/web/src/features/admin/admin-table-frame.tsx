import type { ReactNode } from 'react';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';

/** Management-screen table container: toolbar in the header, grid flush in the panel. */
export function AdminTableFrame({
  toolbar,
  children,
}: {
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Frame>
      {toolbar ? <FrameHeader>{toolbar}</FrameHeader> : null}
      <FramePanel className="p-0">{children}</FramePanel>
    </Frame>
  );
}
