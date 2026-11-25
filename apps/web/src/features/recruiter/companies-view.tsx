'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Building2, Plus } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { AppDataGrid, type AppDataGridColumn } from '@/components/reui/app-data-grid';
import { Badge } from '@/components/reui/badge';
import type { FilterField } from '@/components/reui/filters/filters-types';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import { TableFilters } from '@/components/reui/table-filters';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { PageHeader } from '@/components/page/page-header';
import { StatusBadge } from '@/components/page/status-badge';
import type { AdminCompanyItem, AdminPage } from '@/features/admin/types';
import type { CompanyMembershipItem } from '@/features/recruiter/types';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { apiRequest, fetchMe, getUserFacingError, hasWorkspaceAccess } from '@/lib/api-client';
import { useRealtimeInvalidation } from '@/lib/realtime/use-realtime-invalidation';

const COMPANY_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;

type SortField = 'createdAt' | 'name' | 'jobCount' | 'membershipCount';
type Sort = { by: SortField; order: 'asc' | 'desc' };

type AdminCompaniesQuery = {
  page: number;
  pageSize: number;
  sort: Sort;
  q: string;
  status: string;
  ownership: string;
  jobs: string;
};

function adminCompaniesPath({
  page,
  pageSize,
  sort,
  q,
  status,
  ownership,
  jobs,
}: AdminCompaniesQuery) {
  const params = new URLSearchParams({
    page: String(page),
    limit: String(pageSize),
    sortBy: sort.by,
    sortOrder: sort.order,
  });
  if (q) params.set('q', q);
  if (status) params.set('status', status);
  if (ownership) params.set('ownership', ownership);
  if (jobs) params.set('jobs', jobs);
  return `/api/admin/companies?${params}`;
}

function SortButton({
  label,
  field,
  sort,
  onSort,
  ariaLabel,
}: {
  label: string;
  field: SortField;
  sort: Sort;
  onSort: (field: SortField) => void;
  ariaLabel: string;
}) {
  const active = sort.by === field;
  const Icon = !active ? ArrowUpDown : sort.order === 'asc' ? ArrowUp : ArrowDown;
  return (
    <button
      type="button"
      aria-label={ariaLabel}
      onClick={() => onSort(field)}
      className="inline-flex items-center gap-1 transition-colors hover:text-foreground"
    >
      {label}
      <Icon className={active ? 'size-3.5' : 'size-3.5 text-muted-foreground/60'} />
    </button>
  );
}

export function CompaniesView() {
  const t = useTranslations('recruiter');
  const adminT = useTranslations('admin');
  const commonT = useTranslations('common');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const router = useRouter();
  const [items, setItems] = useState<CompanyMembershipItem[]>([]);
  const [catalogue, setCatalogue] = useState<AdminPage<AdminCompanyItem> | null>(null);
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const [ownership, setOwnership] = useState('');
  const [jobs, setJobs] = useState('');
  const [role, setRole] = useState('');
  const [sort, setSort] = useState<Sort>({ by: 'createdAt', order: 'desc' });
  const [pageSize, setPageSize] = useState(25);
  const [reload, setReload] = useState(0);
  const [loadedKey, setLoadedKey] = useState<string | null>(null);
  const [loadFailure, setLoadFailure] = useState<{ key: string; message: string } | null>(null);
  const requestKey = [page, pageSize, q, status, ownership, jobs, sort.by, sort.order, reload].join(
    '\u0000',
  );
  const loading = loadedKey !== requestKey;
  const loadError = loadFailure?.key === requestKey ? loadFailure.message : null;

  useEffect(() => {
    const timer = setTimeout(() => {
      setQ(search.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const session = await fetchMe();
        if (cancelled) return;
        if (!hasWorkspaceAccess(session, 'recruiter')) {
          router.replace('/login');
          return;
        }
        const adminAccess = hasWorkspaceAccess(session, 'admin');
        setIsAdmin(adminAccess);
        if (adminAccess) {
          const result = await apiRequest<AdminPage<AdminCompanyItem>>(
            adminCompaniesPath({ page, pageSize, sort, q, status, ownership, jobs }),
          );
          if (!cancelled) setCatalogue(result);
        } else if (loadedKey === null || loadFailure !== null) {
          const result = await apiRequest<CompanyMembershipItem[]>('/api/companies/me');
          if (!cancelled) setItems(result);
        }
        if (!cancelled) setLoadFailure((current) => (current?.key === requestKey ? null : current));
      } catch (error) {
        if (!cancelled)
          setLoadFailure({
            key: requestKey,
            message: getUserFacingError(error, t('companiesLoadError')),
          });
      } finally {
        if (!cancelled) setLoadedKey(requestKey);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
    // loadedKey is only read to fetch memberships once; it must not retrigger loads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, pageSize, q, status, ownership, jobs, sort, requestKey, router, t]);

  // Membership/role changes pushed to this user reload the active snapshot (memberships or the
  // admin catalogue) in place; filters, sort and page are untouched.
  useRealtimeInvalidation({
    key: isAdmin ? `recruiter-companies:admin:${requestKey}` : 'recruiter-companies:member',
    topics: ['me'],
    resources: ['access'],
    mode: 'collection',
    enabled: isAdmin !== null && loadedKey !== null,
    refresh: async (signal) => {
      if (isAdmin) {
        const result = await apiRequest<AdminPage<AdminCompanyItem>>(
          adminCompaniesPath({ page, pageSize, sort, q, status, ownership, jobs }),
          { signal },
        );
        if (!signal.aborted) setCatalogue(result);
      } else {
        const result = await apiRequest<CompanyMembershipItem[]>('/api/companies/me', { signal });
        if (!signal.aborted) setItems(result);
      }
    },
  });

  const roles = useMemo(() => [...new Set(items.map((item) => item.role))], [items]);
  const memberStatuses = useMemo(() => [...new Set(items.map((item) => item.status))], [items]);
  const memberRows = useMemo(() => {
    const term = q.toLocaleLowerCase();
    return items
      .filter(
        (item) =>
          (!role || item.role === role) &&
          (!status || item.status === status) &&
          (!term ||
            item.company.name.toLocaleLowerCase().includes(term) ||
            item.company.slug.toLocaleLowerCase().includes(term)),
      )
      .sort((a, b) =>
        sort.by === 'name'
          ? a.company.name.localeCompare(b.company.name) * (sort.order === 'asc' ? 1 : -1)
          : 0,
      );
  }, [items, q, role, status, sort]);

  function toggleSort(field: SortField) {
    setSort((current) =>
      current.by === field
        ? { by: field, order: current.order === 'asc' ? 'desc' : 'asc' }
        : { by: field, order: field === 'name' ? 'asc' : 'desc' },
    );
    setPage(1);
  }

  function clearFilters() {
    setSearch('');
    setQ('');
    setStatus('');
    setOwnership('');
    setJobs('');
    setRole('');
    setPage(1);
  }

  const filtered = Boolean(q || status || ownership || jobs || role);
  const sortLabel = (field: string) => t('sortBy', { field });
  const total = isAdmin ? (catalogue?.pagination.total ?? 0) : memberRows.length;
  const filterFields: FilterField[] = [
    {
      id: 'search',
      label: t('companySearchAria'),
      type: 'text',
      placeholder: t('companySearchPlaceholder'),
    },
    {
      id: 'status',
      label: adminT('filterCompaniesByStatus'),
      type: 'select',
      options: isAdmin
        ? COMPANY_STATUSES.map((value) => ({ value, label: labels.companyStatus(value) }))
        : memberStatuses.map((value) => ({ value, label: labels.membershipStatus(value) })),
    },
    ...(isAdmin
      ? [
          {
            id: 'ownership',
            label: t('ownershipFilterAria'),
            type: 'select' as const,
            options: [
              { value: 'ASSIGNED', label: t('ownershipAssigned') },
              { value: 'UNASSIGNED', label: t('ownershipUnassigned') },
            ],
          },
          {
            id: 'jobs',
            label: t('jobsFilterAria'),
            type: 'select' as const,
            options: [
              { value: 'WITH_JOBS', label: t('jobsWith') },
              { value: 'WITHOUT_JOBS', label: t('jobsWithout') },
            ],
          },
        ]
      : roles.length > 1
        ? [
            {
              id: 'role',
              label: t('roleFilterAria'),
              type: 'select' as const,
              options: roles.map((value) => ({ value, label: labels.membershipRole(value) })),
            },
          ]
        : []),
  ];

  const emptyCompanies = <EmptyCompanies filtered={filtered} onClear={clearFilters} />;
  const sortButton = (label: string, field: SortField) => (
    <SortButton
      label={label}
      field={field}
      sort={sort}
      onSort={toggleSort}
      ariaLabel={sortLabel(label)}
    />
  );
  const companyCell = (id: string, name: string, subtitle: string, deleted = false) => (
    <div className="flex min-w-0 flex-col whitespace-normal py-1">
      {deleted ? (
        <span className="truncate font-medium opacity-60">{name}</span>
      ) : (
        <Link
          href={`/recruiter/companies/${id}`}
          className="truncate font-medium hover:underline"
          title={name}
        >
          {name}
        </Link>
      )}
      <span className="truncate text-xs text-muted-foreground">{subtitle}</span>
    </div>
  );
  const adminColumns: AppDataGridColumn<AdminCompanyItem>[] = [
    {
      id: 'name',
      header: () => sortButton(adminT('tableCompany'), 'name'),
      size: 300,
      cell: ({ row }) =>
        companyCell(
          row.original.id,
          row.original.name,
          row.original.slug,
          Boolean(row.original.deletedAt),
        ),
    },
    {
      id: 'status',
      header: adminT('tableStatus'),
      size: 200,
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1.5 py-1">
          <StatusBadge
            status={row.original.status}
            label={labels.companyStatus(row.original.status)}
          />
          {row.original.deletedAt ? (
            <Badge variant="destructive-light">{t('deletedCompany')}</Badge>
          ) : null}
        </div>
      ),
    },
    {
      id: 'owner',
      header: t('tableOwner'),
      size: 140,
      cell: ({ row }) => (
        <Badge variant={row.original.hasOwner ? 'outline' : 'warning-light'}>
          {row.original.hasOwner ? t('ownerAssignedLabel') : t('ownerUnassignedLabel')}
        </Badge>
      ),
    },
    {
      id: 'jobCount',
      header: () => sortButton(adminT('tableJobs'), 'jobCount'),
      size: 100,
      cell: ({ row }) => (
        <span className="tabular-nums">{format.number(row.original.jobCount)}</span>
      ),
    },
    {
      id: 'membershipCount',
      header: () => sortButton(adminT('tableMembers'), 'membershipCount'),
      size: 120,
      cell: ({ row }) => (
        <span className="tabular-nums">{format.number(row.original.membershipCount)}</span>
      ),
    },
    {
      id: 'createdAt',
      header: () => sortButton(adminT('tableCreated'), 'createdAt'),
      size: 140,
      cell: ({ row }) => (
        <span className="tabular-nums">{format.date(row.original.createdAt)}</span>
      ),
    },
  ];
  const memberColumns: AppDataGridColumn<CompanyMembershipItem>[] = [
    {
      id: 'name',
      header: () => sortButton(adminT('tableCompany'), 'name'),
      size: 320,
      cell: ({ row }) =>
        companyCell(
          row.original.company.id,
          row.original.company.name,
          row.original.company.description ?? row.original.company.slug,
        ),
    },
    {
      id: 'industries',
      header: t('tableIndustries'),
      size: 280,
      cell: ({ row }) => (
        <div className="flex flex-wrap gap-1.5 py-1">
          {row.original.company.industries.slice(0, 3).map((industry) => (
            <Badge key={industry.id ?? industry.name} variant="outline" className="max-w-48">
              <span className="truncate">{industry.name}</span>
            </Badge>
          ))}
          {row.original.company.industries.length > 3 ? (
            <Badge variant="outline">
              +{format.number(row.original.company.industries.length - 3)}
            </Badge>
          ) : null}
        </div>
      ),
    },
    {
      id: 'role',
      header: t('tableRole'),
      size: 140,
      cell: ({ row }) => (
        <Badge variant="outline">{labels.membershipRole(row.original.role)}</Badge>
      ),
    },
    {
      id: 'status',
      header: adminT('tableStatus'),
      size: 140,
      cell: ({ row }) => (
        <StatusBadge
          status={row.original.status}
          label={labels.membershipStatus(row.original.status)}
        />
      ),
    },
  ];
  const retry = () => setReload((current) => current + 1);
  const noMemberships = isAdmin === false && items.length === 0 && !loading && !loadError;

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title={isAdmin ? t('companyCatalogue') : t('companies')}
        description={isAdmin ? t('allCompaniesDescription') : t('companiesDescription')}
        action={
          <Button nativeButton={false} render={<Link href="/recruiter/companies/new" />}>
            <Plus />
            {t('createCompany')}
          </Button>
        }
      />
      <Frame>
        {isAdmin !== null || loadError ? (
          <FrameHeader className="flex flex-wrap items-center gap-3">
            <TableFilters
              fields={filterFields}
              values={{ search, status, ownership, jobs, role }}
              onChange={(values) => {
                setSearch(values.search ?? '');
                setStatus(values.status ?? '');
                setOwnership(values.ownership ?? '');
                setJobs(values.jobs ?? '');
                setRole(values.role ?? '');
                setPage(1);
              }}
            />
            {total > 0 || filtered ? (
              <span className="text-xs tabular-nums text-muted-foreground lg:ml-auto">
                {t('companiesTotal', { count: format.number(total) })}
              </span>
            ) : null}
          </FrameHeader>
        ) : null}
        <FramePanel className="p-0">
          {isAdmin === null ? (
            loadError ? (
              <div className="flex flex-col items-start gap-3 p-4">
                <Alert variant="destructive">
                  <AlertTitle>{t('companiesLoadError')}</AlertTitle>
                  <AlertDescription>{loadError}</AlertDescription>
                </Alert>
                <Button variant="outline" onClick={retry}>
                  {commonT('retry')}
                </Button>
              </div>
            ) : (
              <Skeleton className="h-72" />
            )
          ) : isAdmin ? (
            <AppDataGrid
              columns={adminColumns}
              data={catalogue?.items ?? []}
              getRowId={(row) => row.id}
              loading={loading}
              error={loadError}
              onRetry={retry}
              minWidth={860}
              empty={emptyCompanies}
              pagination={{
                page,
                pageSize,
                total: catalogue?.pagination.total ?? 0,
                onPageChange: setPage,
                onPageSizeChange: (size) => {
                  setPageSize(size);
                  setPage(1);
                },
              }}
            />
          ) : noMemberships ? (
            <PageEmptyState
              title={t('noCompaniesTitle')}
              description={t('noCompaniesDescription')}
              icon={<Building2 />}
            >
              <Button nativeButton={false} render={<Link href="/recruiter/companies/new" />}>
                {t('createCompany')}
              </Button>
            </PageEmptyState>
          ) : (
            <AppDataGrid
              columns={memberColumns}
              data={memberRows}
              getRowId={(row) => row.id}
              loading={loading}
              error={loadError}
              onRetry={retry}
              minWidth={720}
              empty={emptyCompanies}
            />
          )}
        </FramePanel>
      </Frame>
    </div>
  );
}

function EmptyCompanies({ filtered, onClear }: { filtered: boolean; onClear: () => void }) {
  const t = useTranslations('recruiter');
  const adminT = useTranslations('admin');
  return (
    <PageEmptyState
      title={filtered ? t('noCompaniesMatch') : adminT('noCompaniesFound')}
      description={adminT('noCompaniesDescription')}
      icon={<Building2 />}
    >
      {filtered ? (
        <Button variant="outline" onClick={onClear}>
          {t('clearFilters')}
        </Button>
      ) : null}
    </PageEmptyState>
  );
}
