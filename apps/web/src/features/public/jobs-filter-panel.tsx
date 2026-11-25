'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { ListFilter } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import { CategoryFilter } from '@/components/reui/category-filter';
import { AdvancedFilterSheet, QuickFilterSelect } from '@/components/filter/filter-primitives';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@hiresense/ui/components/sheet';
import type { JobFacets } from './types';

export const FILTER_KEYS = [
  'industryId',
  'employmentType',
  'workplaceType',
  'skillId',
  'experienceMinMonths',
  'experienceMaxMonths',
  'salaryCurrency',
  'salaryMin',
] as const;
export type FilterKey = (typeof FILTER_KEYS)[number];
export type JobFilterValues = Record<FilterKey, string>;
export type JobFilterChange = Partial<Record<FilterKey, string | null>>;

const EXPERIENCE_OPTIONS = [
  { value: '0:0', labelKey: 'expNoExp' },
  { value: '1:12', labelKey: 'expUpTo1' },
  { value: '13:24', labelKey: 'exp1To2' },
  { value: '25:36', labelKey: 'exp2To3' },
  { value: '37:48', labelKey: 'exp3To4' },
  { value: '49:', labelKey: 'exp4Plus' },
] as const;

const SALARY_OPTIONS = [
  { value: 'VND:10000000', currency: 'VND', amount: 10_000_000 },
  { value: 'VND:15000000', currency: 'VND', amount: 15_000_000 },
  { value: 'VND:20000000', currency: 'VND', amount: 20_000_000 },
  { value: 'VND:30000000', currency: 'VND', amount: 30_000_000 },
  { value: 'VND:50000000', currency: 'VND', amount: 50_000_000 },
  { value: 'USD:500', currency: 'USD', amount: 500 },
  { value: 'USD:1000', currency: 'USD', amount: 1000 },
  { value: 'USD:2000', currency: 'USD', amount: 2000 },
] as const;

export function useRangeOptions() {
  const t = useTranslations('public.jobs');
  const format = useAppFormatters();
  return {
    experience: EXPERIENCE_OPTIONS.map((item) => ({
      value: item.value as string,
      label: t(item.labelKey),
    })),
    salary: SALARY_OPTIONS.map((item) => ({
      value: item.value as string,
      label: format.salaryRange(item.amount, null, item.currency),
    })),
  };
}

function AdvancedFields({
  facets,
  value,
  onChange,
  showIndustry = true,
}: {
  facets: JobFacets | null;
  value: JobFilterValues;
  onChange: (changes: JobFilterChange) => void;
  showIndustry?: boolean;
}) {
  const t = useTranslations('public.jobs');
  const labels = useDomainLabels();
  return (
    <div className="flex flex-col gap-5">
      {showIndustry ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-medium">{t('industry')}</h3>
          <Select
            value={value.industryId || '__all__'}
            onValueChange={(next) => onChange({ industryId: next === '__all__' ? null : next })}
          >
            <SelectTrigger className="w-full" aria-label={t('industry')}>
              <SelectValue placeholder={t('allIndustries')}>
                {value.industryId && value.industryId !== '__all__'
                  ? (facets?.industries.find((item) => item.id === value.industryId)?.name ??
                    t('industry'))
                  : t('allIndustries')}
              </SelectValue>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="__all__">{t('allIndustries')}</SelectItem>
              {facets?.industries.map((item) => (
                <SelectItem key={item.id} value={item.id}>
                  {item.name} ({item.count})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </section>
      ) : null}
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{t('employmentType')}</h3>
        <CategoryFilter
          options={[
            { value: '', label: t('allEmploymentTypes') },
            ...(facets?.employmentTypes.map((item) => ({
              value: item.value,
              label: labels.employmentType(item.value),
              count: item.count,
            })) ?? []),
          ]}
          value={value.employmentType}
          onChange={(next) => onChange({ employmentType: next || null })}
          ariaLabel={t('employmentType')}
          size="sm"
        />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-medium">{t('skill')}</h3>
        <CategoryFilter
          options={[
            { value: '', label: t('anySkill') },
            ...(facets?.skills.map((item) => ({
              value: item.id,
              label: item.name,
              count: item.count,
            })) ?? []),
          ]}
          value={value.skillId}
          onChange={(next) => onChange({ skillId: next || null })}
          ariaLabel={t('skill')}
          size="sm"
        />
      </section>
    </div>
  );
}

function QuickFilters({
  facets,
  value,
  onChange,
  className = 'flex flex-wrap items-center gap-2',
}: {
  facets: JobFacets | null;
  value: JobFilterValues;
  onChange: (changes: JobFilterChange) => void;
  className?: string;
}) {
  const t = useTranslations('public.jobs');
  const labels = useDomainLabels();
  const rangeOptions = useRangeOptions();
  const experienceValue =
    value.experienceMinMonths || value.experienceMaxMonths
      ? `${value.experienceMinMonths}:${value.experienceMaxMonths}`
      : '';
  const salaryValue =
    value.salaryCurrency && value.salaryMin ? `${value.salaryCurrency}:${value.salaryMin}` : '';
  return (
    <div className={className}>
      <QuickFilterSelect
        label={t('industry')}
        value={value.industryId}
        onChange={(next) => onChange({ industryId: next || null })}
        options={
          facets?.industries.map((item) => ({
            value: item.id,
            label: item.name,
            count: item.count,
          })) ?? []
        }
        allLabel={t('allIndustries')}
        ariaLabel={t('industry')}
        size="sm"
      />
      <QuickFilterSelect
        label={t('workplaceType')}
        value={value.workplaceType}
        onChange={(next) => onChange({ workplaceType: next || null })}
        options={
          facets?.workplaceTypes.map((item) => ({
            value: item.value,
            label: labels.workplaceType(item.value),
            count: item.count,
          })) ?? []
        }
        allLabel={t('anyWorkplace')}
        ariaLabel={t('workplaceType')}
        size="sm"
      />
      <QuickFilterSelect
        label={t('experience')}
        value={experienceValue}
        onChange={(next) => {
          if (!next) {
            onChange({ experienceMinMonths: null, experienceMaxMonths: null });
            return;
          }
          const [min, max] = next.split(':');
          onChange({ experienceMinMonths: min || null, experienceMaxMonths: max || null });
        }}
        options={rangeOptions.experience}
        allLabel={t('anyExperience')}
        ariaLabel={t('experience')}
        size="sm"
      />
      <QuickFilterSelect
        label={t('salary')}
        value={salaryValue}
        onChange={(next) => {
          if (!next) {
            onChange({ salaryCurrency: null, salaryMin: null });
            return;
          }
          const [currency, min] = next.split(':');
          onChange({ salaryCurrency: currency || null, salaryMin: min || null });
        }}
        options={rangeOptions.salary}
        allLabel={t('anySalary')}
        ariaLabel={t('salary')}
        size="sm"
      />
    </div>
  );
}

function AdvancedFilterEditor({
  facets,
  employmentType,
  skillId,
  activeCount,
  onApply,
}: {
  facets: JobFacets | null;
  employmentType: string;
  skillId: string;
  activeCount: number;
  onApply: (changes: { employmentType: string | null; skillId: string | null }) => void;
}) {
  const t = useTranslations('public.jobs');
  const [draftEmployment, setDraftEmployment] = useState(employmentType);
  const [draftSkill, setDraftSkill] = useState(skillId);
  return (
    <AdvancedFilterSheet
      triggerLabel={t('filters')}
      activeCount={activeCount}
      title={t('filterJobs')}
      description={t('filterDrawerDescription')}
      applyLabel={t('applyFilters')}
      resetLabel={t('clearAll')}
      onApply={() => {
        onApply({ employmentType: draftEmployment || null, skillId: draftSkill || null });
      }}
      onReset={() => {
        setDraftEmployment('');
        setDraftSkill('');
        onApply({ employmentType: null, skillId: null });
      }}
    >
      <AdvancedFields
        facets={facets}
        value={
          {
            industryId: '',
            workplaceType: '',
            experienceMinMonths: '',
            experienceMaxMonths: '',
            salaryCurrency: '',
            salaryMin: '',
            employmentType: draftEmployment,
            skillId: draftSkill,
          } satisfies JobFilterValues
        }
        onChange={(changes) => {
          if (changes.employmentType !== undefined)
            setDraftEmployment(changes.employmentType ?? '');
          if (changes.skillId !== undefined) setDraftSkill(changes.skillId ?? '');
        }}
      />
    </AdvancedFilterSheet>
  );
}

export function JobsFilterPanel({
  facets,
  filters,
  totalActiveCount,
  advancedCount,
  onChange,
  onAdvancedApply,
  onClearAll,
}: {
  facets: JobFacets | null;
  filters: JobFilterValues;
  totalActiveCount: number;
  advancedCount: number;
  onChange: (changes: JobFilterChange) => void;
  onAdvancedApply: (changes: { employmentType: string | null; skillId: string | null }) => void;
  onClearAll: () => void;
}) {
  const t = useTranslations('public.jobs');
  return (
    <>
      <div className="hidden flex-wrap items-center gap-2 md:flex">
        <QuickFilters facets={facets} value={filters} onChange={onChange} />
        <AdvancedFilterEditor
          key={`${filters.employmentType}|${filters.skillId}`}
          facets={facets}
          employmentType={filters.employmentType}
          skillId={filters.skillId}
          activeCount={advancedCount}
          onApply={onAdvancedApply}
        />
      </div>
      <div className="md:hidden">
        <Sheet>
          <SheetTrigger render={<Button variant="outline" />}>
            <ListFilter />
            {t('filters')}
            {totalActiveCount > 0 ? (
              <Badge variant="primary-light" className="tabular-nums">
                {totalActiveCount}
              </Badge>
            ) : null}
          </SheetTrigger>
          <SheetContent side="bottom" className="max-h-[85vh]">
            <SheetHeader>
              <SheetTitle>{t('filterJobs')}</SheetTitle>
              <SheetDescription>{t('filterDrawerDescription')}</SheetDescription>
            </SheetHeader>
            <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4">
              <QuickFilters
                facets={facets}
                value={filters}
                onChange={onChange}
                className="flex flex-col items-start gap-2"
              />
              <AdvancedFields
                facets={facets}
                value={filters}
                onChange={onChange}
                showIndustry={false}
              />
            </div>
            <SheetFooter>
              <Button type="button" variant="outline" onClick={onClearAll}>
                {t('clearAll')}
              </Button>
            </SheetFooter>
          </SheetContent>
        </Sheet>
      </div>
    </>
  );
}
