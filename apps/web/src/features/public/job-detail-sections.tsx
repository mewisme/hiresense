'use client';

import Link from 'next/link';
import { Fragment, useRef } from 'react';
import { useTranslations } from 'next-intl';
import { ArrowLeft } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { Item, ItemContent, ItemDescription, ItemTitle } from '@hiresense/ui/components/item';
import { Separator } from '@hiresense/ui/components/separator';
import { Scrollspy } from '@/components/reui/scrollspy';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { CompanyLogo } from './company-logo';
import type { PublicJobListItem } from './types';

export type JobSectionId =
  | 'overview'
  | 'description'
  | 'responsibilities'
  | 'requirements'
  | 'benefits'
  | 'workingTime'
  | 'benefitTags'
  | 'categories'
  | 'industries'
  | 'requirementTags'
  | 'howToApply'
  | 'skills'
  | 'softSkills'
  | 'aboutCompany';

export function sectionDomId(id: JobSectionId) {
  return `job-section-${id}`;
}

export function getJobSections(job: PublicJobListItem): JobSectionId[] {
  const v = job.version;
  const sections: (JobSectionId | null)[] = [
    v.summary ? 'overview' : null,
    'description',
    v.responsibilities ? 'responsibilities' : null,
    v.requirements.length > 0 ? 'requirements' : null,
    v.benefits.length > 0 ? 'benefits' : null,
    v.workingTime.length > 0 ? 'workingTime' : null,
    v.benefitTags.length > 0 ? 'benefitTags' : null,
    v.categories.length > 0 ? 'categories' : null,
    v.industries.length > 0 ? 'industries' : null,
    v.requirementTags.length > 0 ? 'requirementTags' : null,
    v.howToApply.length > 0 ? 'howToApply' : null,
    'skills',
    v.softSkills.length > 0 ? 'softSkills' : null,
    job.company.description ? 'aboutCompany' : null,
  ];
  return sections.filter((id): id is JobSectionId => id !== null);
}

function useSectionTitle() {
  const t = useTranslations('public.jobDetail');
  return (id: JobSectionId, companyName: string) =>
    id === 'aboutCompany' ? t('aboutCompany', { name: companyName }) : t(id);
}

function DetailSection({
  id,
  title,
  children,
}: {
  id: JobSectionId;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section id={sectionDomId(id)} className="flex min-w-0 flex-col gap-3">
      <h2 className="text-display text-xl">{title}</h2>
      {children}
    </section>
  );
}

function ProseText({ children, clamp }: { children: string; clamp?: boolean }) {
  return (
    <p
      className={`whitespace-pre-wrap break-words text-sm leading-7 text-muted-foreground${clamp ? ' line-clamp-6' : ''}`}
    >
      {children}
    </p>
  );
}

function LineList({ lines }: { lines: string[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1.5 pl-5 text-sm leading-7 text-muted-foreground marker:text-muted-foreground/60">
      {lines.map((line, index) => (
        <li key={`${index}:${line}`} className="break-words">
          {line}
        </li>
      ))}
    </ul>
  );
}

function BadgeWrap({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}

const WRAP_BADGE = 'h-auto max-w-full whitespace-normal text-left';

export function JobDetailSections({ job }: { job: PublicJobListItem }) {
  const t = useTranslations('public.jobDetail');
  const title = useSectionTitle();
  const v = job.version;
  const ids = getJobSections(job);

  function body(id: JobSectionId) {
    switch (id) {
      case 'overview':
        return <ProseText>{v.summary ?? ''}</ProseText>;
      case 'description':
        return <ProseText>{v.description}</ProseText>;
      case 'responsibilities':
        return <ProseText>{v.responsibilities ?? ''}</ProseText>;
      case 'requirements':
        return <LineList lines={v.requirements} />;
      case 'benefits':
        return <LineList lines={v.benefits} />;
      case 'workingTime':
        return <LineList lines={v.workingTime} />;
      case 'howToApply':
        return <LineList lines={v.howToApply} />;
      case 'benefitTags':
        return (
          <BadgeWrap>
            {v.benefitTags.map((tag) => (
              <Badge key={`${tag.kind}:${tag.name}`} variant="outline" className={WRAP_BADGE}>
                {tag.name}
              </Badge>
            ))}
          </BadgeWrap>
        );
      case 'categories':
        return (
          <BadgeWrap>
            {v.categories.map((category) => (
              <Badge key={category.id} variant="outline" className={WRAP_BADGE}>
                {category.path.join(' › ')}
              </Badge>
            ))}
          </BadgeWrap>
        );
      case 'industries':
        return (
          <BadgeWrap>
            {v.industries.map((industry) => (
              <Badge key={industry.id} variant="outline" className={WRAP_BADGE}>
                {industry.name}
              </Badge>
            ))}
          </BadgeWrap>
        );
      case 'requirementTags':
        return (
          <BadgeWrap>
            {v.requirementTags.map((tag) => (
              <Badge key={tag} variant="outline" className={WRAP_BADGE}>
                {tag}
              </Badge>
            ))}
          </BadgeWrap>
        );
      case 'skills':
        return (
          <BadgeWrap>
            {v.skills.length > 0 ? (
              v.skills.map((skill) => (
                <Badge
                  key={skill.skillId}
                  variant={skill.isRequired ? 'primary-light' : 'outline'}
                  className={WRAP_BADGE}
                >
                  {skill.name}
                  {skill.isRequired ? t('requiredSkill') : t('preferredSkill')}
                </Badge>
              ))
            ) : (
              <span className="text-sm text-muted-foreground">{t('noSkills')}</span>
            )}
          </BadgeWrap>
        );
      case 'softSkills':
        return (
          <BadgeWrap>
            {v.softSkills.map((name) => (
              <Badge key={name} variant="outline" className={WRAP_BADGE}>
                {name}
              </Badge>
            ))}
          </BadgeWrap>
        );
      case 'aboutCompany':
        return (
          <>
            <ProseText clamp>{job.company.description ?? ''}</ProseText>
            <Link
              href={`/companies/${job.company.id}`}
              className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
            >
              {t('viewCompany')}
              <ArrowLeft className="size-3.5 rotate-180" />
            </Link>
          </>
        );
    }
  }

  return (
    <>
      {ids.map((id, index) => (
        <Fragment key={id}>
          {index > 0 ? <Separator /> : null}
          <DetailSection id={id} title={title(id, job.company.name)}>
            {body(id)}
          </DetailSection>
        </Fragment>
      ))}
    </>
  );
}

// Table of contents driven by Scrollspy; the page itself scrolls, so the target is the document.
export function JobSectionNav({ job }: { job: PublicJobListItem }) {
  const t = useTranslations('public.jobDetail');
  const title = useSectionTitle();
  const documentRef = useRef<Document | null>(typeof document === 'undefined' ? null : document);
  const ids = getJobSections(job);
  return (
    <nav aria-label={t('onThisPage')} className="hidden flex-col gap-2 lg:flex">
      <p className="text-xs font-medium text-muted-foreground">{t('onThisPage')}</p>
      <Scrollspy targetRef={documentRef} offset={96} history={false} className="flex flex-col">
        {ids.map((id) => (
          <a
            key={id}
            href={`#${sectionDomId(id)}`}
            data-scrollspy-anchor={sectionDomId(id)}
            className="truncate border-l py-1 pl-3 text-sm text-muted-foreground transition-colors hover:text-foreground data-[active=true]:border-primary data-[active=true]:font-medium data-[active=true]:text-foreground"
          >
            {title(id, job.company.name)}
          </a>
        ))}
      </Scrollspy>
    </nav>
  );
}

export function RelatedJobItem({ job }: { job: PublicJobListItem }) {
  const labels = useDomainLabels();
  return (
    <Item
      variant="outline"
      render={<Link href={`/jobs/${job.id}`} />}
      className="min-w-0 items-start transition-colors hover:bg-muted/50"
    >
      <CompanyLogo
        logoUrl={job.company.logoUrl}
        name={job.company.name}
        className="size-10 shrink-0"
      />
      <ItemContent className="min-w-0">
        <ItemTitle className="line-clamp-1">{job.version.title}</ItemTitle>
        <ItemDescription className="line-clamp-1">{job.company.name}</ItemDescription>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {job.version.locations.slice(0, 1).map((item) => (
            <Badge key={item.displayName} variant="outline">
              {item.displayName}
            </Badge>
          ))}
          {job.version.workplaceType ? (
            <Badge variant="outline">{labels.workplaceType(job.version.workplaceType)}</Badge>
          ) : null}
          {job.version.skills.slice(0, 2).map((skill) => (
            <Badge key={skill.skillId} variant="outline">
              {skill.name}
            </Badge>
          ))}
        </div>
      </ItemContent>
    </Item>
  );
}
