'use client';

import { useTranslations } from 'next-intl';
import { StatusBadge } from '@/components/page/status-badge';
import { AdminEmpty } from '@/features/admin/admin-empty';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';

export interface SkillDirectoryItem {
  id: string;
  name: string;
  normalizedName: string;
  description: string | null;
  isActive: boolean;
  category: { id: string; code: string; name: string } | null;
}

export function SkillDirectoryTable({
  skills,
  categoryLabel,
  loading,
  onClearFilters,
}: {
  skills: SkillDirectoryItem[];
  categoryLabel: (category: NonNullable<SkillDirectoryItem['category']>) => string;
  loading: boolean;
  onClearFilters?: () => void;
}) {
  const t = useTranslations('admin');
  const columns: AppDataGridColumn<SkillDirectoryItem>[] = [
    {
      accessorKey: 'name',
      header: t('tableName'),
      size: 420,
      cell: ({ row }) => (
        <div className="flex flex-col gap-1 whitespace-normal py-1">
          <span className="font-medium">{row.original.name}</span>
          {row.original.description ? (
            <span className="text-xs text-muted-foreground">{row.original.description}</span>
          ) : null}
        </div>
      ),
    },
    {
      id: 'category',
      header: t('tableCategory'),
      size: 280,
      cell: ({ row }) => (
        <span className="whitespace-normal text-sm">
          {row.original.category ? categoryLabel(row.original.category) : t('uncategorizedSkills')}
        </span>
      ),
    },
    {
      accessorKey: 'isActive',
      header: t('tableStatus'),
      size: 140,
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.isActive ? 'ACTIVE' : 'CLOSED'}
          label={row.original.isActive ? t('active') : t('inactive')}
        />
      ),
    },
  ];

  return (
    <AppDataGrid
      columns={columns}
      data={skills}
      getRowId={(row) => row.id}
      loading={loading}
      minWidth={680}
      empty={<AdminEmpty title={t('noSkillsFound')} onClearFilters={onClearFilters} />}
    />
  );
}
