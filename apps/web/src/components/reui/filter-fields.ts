import type { FilterField } from '@/components/reui/filters/filters-types';
import type { JobFacets } from '@/features/public/types';

export type Translate = (k: string) => string;
export interface DomainLabels {
  employmentType: (value: string) => string;
  workplaceType: (value: string) => string;
}

export const SALARY_OPTIONS = [
  { value: 'VND:10000000', label: '10M+ VND' },
  { value: 'VND:15000000', label: '15M+ VND' },
  { value: 'VND:20000000', label: '20M+ VND' },
  { value: 'VND:30000000', label: '30M+ VND' },
  { value: 'VND:50000000', label: '50M+ VND' },
  { value: 'USD:500', label: '500+ USD' },
  { value: 'USD:1000', label: '1,000+ USD' },
  { value: 'USD:2000', label: '2,000+ USD' },
] as const;

export function jobFilterFields(
  facets: JobFacets | null,
  t: Translate,
  labels: DomainLabels,
): FilterField[] {
  return [
    {
      id: 'industryId',
      label: t('industry'),
      type: 'select',
      defaultOperator: 'is',
      options: (facets?.industries ?? []).map((item) => ({
        value: item.id,
        label: item.name,
      })),
    },
    {
      id: 'employmentType',
      label: t('employmentType'),
      type: 'select',
      defaultOperator: 'is',
      options: (facets?.employmentTypes ?? []).map((item) => ({
        value: item.value,
        label: labels.employmentType(item.value),
      })),
    },
    {
      id: 'workplaceType',
      label: t('workplaceType'),
      type: 'select',
      defaultOperator: 'is',
      options: (facets?.workplaceTypes ?? []).map((item) => ({
        value: item.value,
        label: labels.workplaceType(item.value),
      })),
    },
    {
      id: 'skillId',
      label: t('skill'),
      type: 'select',
      defaultOperator: 'is',
      options: (facets?.skills ?? []).map((item) => ({
        value: item.id,
        label: item.name,
      })),
    },
    {
      id: 'experienceRange',
      label: t('experience'),
      type: 'select',
      defaultOperator: 'is',
      options: [
        { value: '0:0', label: t('expNoExp') },
        { value: '1:12', label: t('expUpTo1') },
        { value: '13:24', label: t('exp1To2') },
        { value: '25:36', label: t('exp2To3') },
        { value: '37:48', label: t('exp3To4') },
        { value: '49:', label: t('exp4Plus') },
      ],
    },
    {
      id: 'salaryRange',
      label: t('salary'),
      type: 'select',
      defaultOperator: 'is',
      options: SALARY_OPTIONS.map((item) => ({ value: item.value, label: item.label })),
    },
  ];
}

export function companyFilterFields(facets: JobFacets | null, t: Translate): FilterField[] {
  return [
    {
      id: 'industryId',
      label: t('industry'),
      type: 'select',
      defaultOperator: 'is',
      options: (facets?.industries ?? []).map((item) => ({
        value: item.id,
        label: item.name,
      })),
    },
  ];
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function adminStatusFilterFields(
  applyStatuses: Array<{ value: string; label: string }>,
  t: Translate,
): FilterField[] {
  return [
    {
      id: 'status',
      label: t('status'),
      type: 'select',
      defaultOperator: 'is',
      options: applyStatuses.map((item) => ({ value: item.value, label: item.label })),
    },
  ];
}
