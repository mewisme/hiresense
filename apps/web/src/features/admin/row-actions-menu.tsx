'use client';

import type { ReactNode } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Button } from '@hiresense/ui/components/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@hiresense/ui/components/dropdown-menu';

export interface RowAction {
  key: string;
  label: ReactNode;
  destructive?: boolean;
  onSelect: () => void;
}

/** Overflow menu for table rows; confirmation dialogs stay with the caller. */
export function RowActionsMenu({ actions }: { actions: RowAction[] }) {
  const t = useTranslations('admin');
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon-sm" aria-label={t('rowActions')} />}
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {actions.map((action) => (
          <DropdownMenuItem
            key={action.key}
            variant={action.destructive ? 'destructive' : 'default'}
            onClick={action.onSelect}
          >
            {action.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
