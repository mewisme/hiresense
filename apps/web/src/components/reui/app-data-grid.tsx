'use client';
'use no memo';

import type { ReactNode } from 'react';
import { useTable, type ColumnDef, type PaginationState } from '@tanstack/react-table';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  DataGrid,
  DataGridContainer,
  dataGridFeatures,
  type DataGridFeatures,
} from '@/components/reui/data-grid/data-grid';
import { DataGridTable } from '@/components/reui/data-grid/data-grid-table';
import { DataGridPagination } from '@/components/reui/data-grid/data-grid-pagination';
import { DataGridScrollArea } from '@/components/reui/data-grid/data-grid-scroll-area';

export type AppDataGridColumn<T extends object> = ColumnDef<DataGridFeatures, T>;

export interface AppDataGridServerPagination {
  /** 1-based page. */
  page: number;
  pageSize: number;
  total: number;
  onPageChange: (page: number) => void;
  onPageSizeChange?: (pageSize: number) => void;
  /** Allowed page sizes when the API restricts `limit` (default 25/50/100). */
  pageSizes?: number[];
}

/**
 * The one table for management screens: ReUI DataGrid with i18n labels, error
 * (+ retry), empty, loading and server- or client-side pagination built in.
 * Wrap it in `<Frame><FramePanel className="p-0">`.
 */
export function AppDataGrid<T extends object>({
  columns,
  data,
  getRowId,
  loading,
  error,
  onRetry,
  empty,
  minWidth = 720,
  pagination,
  onRowClick,
}: {
  columns: AppDataGridColumn<T>[];
  data: T[];
  getRowId: (row: T) => string;
  loading: boolean;
  error?: string | null;
  onRetry?: () => void;
  empty: ReactNode;
  minWidth?: number;
  pagination?: AppDataGridServerPagination;
  onRowClick?: (row: T) => void;
}) {
  const t = useTranslations('common');
  const tg = useTranslations('common.dataGrid');
  const serverState: PaginationState | undefined = pagination
    ? { pageIndex: pagination.page - 1, pageSize: pagination.pageSize }
    : undefined;

  const table = useTable({
    features: dataGridFeatures,
    data,
    columns,
    getRowId,
    ...(pagination && serverState
      ? {
          manualPagination: true,
          rowCount: pagination.total,
          state: { pagination: serverState },
          onPaginationChange: (updater) => {
            const next = typeof updater === 'function' ? updater(serverState) : updater;
            if (next.pageSize !== serverState.pageSize) {
              pagination.onPageSizeChange?.(next.pageSize);
            } else if (next.pageIndex !== serverState.pageIndex) {
              pagination.onPageChange(next.pageIndex + 1);
            }
          },
        }
      : { initialState: { pagination: { pageIndex: 0, pageSize: 25 } } }),
  });

  if (error) {
    return (
      <div className="border-t px-4 py-3">
        <Alert variant="destructive">
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{error}</span>
            {onRetry ? (
              <Button variant="outline" size="sm" onClick={onRetry}>
                {t('retry')}
              </Button>
            ) : null}
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  const recordCount = pagination ? pagination.total : data.length;
  const isEmpty = !loading && data.length === 0;

  return (
    <DataGrid
      table={table}
      recordCount={recordCount}
      isLoading={loading}
      emptyMessage={empty}
      onRowClick={onRowClick}
      tableLayout={{ dense: true, width: 'auto' }}
      i18n={{
        labels: {
          loading: tg('loading'),
          empty: tg('empty'),
          rowsPerPage: tg('rowsPerPage'),
          paginationInfo: ({ from, to, count }) => tg('paginationInfo', { from, to, count }),
          previousPage: tg('previous'),
          nextPage: tg('next'),
          goToPage: (page) => tg('goToPage', { page }),
          paginationEllipsis: tg('morePages'),
        },
      }}
    >
      <DataGridContainer>
        <DataGridScrollArea orientation="horizontal">
          <div style={{ minWidth }}>
            <DataGridTable />
          </div>
        </DataGridScrollArea>
      </DataGridContainer>
      {isEmpty ? null : (
        <DataGridPagination
          sizes={pagination?.pageSizes ?? [25, 50, 100]}
          className="border-t px-4 py-3"
        />
      )}
    </DataGrid>
  );
}
