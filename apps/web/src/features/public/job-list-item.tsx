'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { MapPin } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import {
  Item,
  ItemActions,
  ItemContent,
  ItemDescription,
  ItemFooter,
  ItemHeader,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { CompanyLogo } from './company-logo';
import type { JobPersonalizationReason } from '@hiresense/types';
import type { PublicJobListItem } from './types';

function ReasonBadge({ reason }: { reason: JobPersonalizationReason }) {
  const t = useTranslations('public.jobs.personalization');
  const label =
    reason.code === 'SKILLS'
      ? t('reasonSkills', { count: reason.matchedSkillCount })
      : reason.code === 'ROLE'
        ? t('reasonRole')
        : reason.code === 'LOCATION'
          ? t('reasonLocation')
          : reason.code === 'EXPERIENCE'
            ? t('reasonExperience')
            : reason.code === 'SEARCH_INTEREST'
              ? t('reasonSearch')
              : reason.code === 'SAVED_INTEREST'
                ? t('reasonSaved')
                : t('reasonApplied');
  return (
    <Badge variant="primary-light" className="h-auto max-w-full whitespace-normal">
      {label}
    </Badge>
  );
}

export function JobListItem({
  job,
  reasons = [],
}: {
  job: PublicJobListItem;
  reasons?: JobPersonalizationReason[];
}) {
  const format = useAppFormatters();
  const t = useTranslations('public.jobs');
  const labels = useDomainLabels();
  const min = job.version.salaryMin ? Number(job.version.salaryMin) : null;
  const max = job.version.salaryMax ? Number(job.version.salaryMax) : null;
  const salary = format.salaryRange(min, max, job.version.salaryCurrency ?? 'VND');
  return (
    <Item
      variant="outline"
      size="sm"
      render={<Link href={`/jobs/${job.id}`} />}
      className="min-w-0 items-start transition-colors hover:bg-muted/50"
    >
      <CompanyLogo
        logoUrl={job.company.logoUrl}
        name={job.company.name}
        className="size-10 shrink-0"
      />
      <ItemContent className="min-w-0">
        <ItemHeader className="items-start">
          <div className="flex min-w-0 flex-col gap-0.5">
            <ItemTitle className="text-base">{job.version.title}</ItemTitle>
            <p className="truncate text-xs text-muted-foreground">{job.company.name}</p>
          </div>
          {salary ? (
            <ItemActions className="hidden shrink-0 sm:flex">
              <span className="text-sm font-medium tabular-nums text-primary">{salary}</span>
            </ItemActions>
          ) : null}
        </ItemHeader>
        <ItemDescription className="line-clamp-1">
          {job.version.summary ?? t('searchSummaryFallback')}
        </ItemDescription>
        {salary ? (
          <span className="text-xs font-medium tabular-nums text-primary sm:hidden">{salary}</span>
        ) : null}
        {reasons.length > 0 ? (
          <div className="flex flex-wrap gap-1.5">
            {reasons.map((reason) => (
              <ReasonBadge key={reason.code} reason={reason} />
            ))}
          </div>
        ) : null}
        <ItemFooter className="flex-wrap justify-start gap-1.5">
          {Array.from(new Set(job.version.locations.map((location) => location.displayName)))
            .slice(0, 2)
            .map((displayName) => (
              <Badge key={displayName} variant="outline">
                <MapPin />
                {displayName}
              </Badge>
            ))}
          {job.version.employmentType ? (
            <Badge variant="outline">{labels.employmentType(job.version.employmentType)}</Badge>
          ) : null}
          {job.version.workplaceType ? (
            <Badge variant="outline">{labels.workplaceType(job.version.workplaceType)}</Badge>
          ) : null}
          {job.version.skills.slice(0, 3).map((skill) => (
            <Badge key={skill.skillId} variant="outline">
              {skill.name}
            </Badge>
          ))}
        </ItemFooter>
      </ItemContent>
    </Item>
  );
}
