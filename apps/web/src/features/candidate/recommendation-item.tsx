'use client';

import Link from 'next/link';
import { Building2, ChevronDown, Clock, MapPin } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type {
  CandidateRecommendationItem,
  RecommendationPublicAxis,
  RecommendationPublicCitation,
} from '@hiresense/types';
import { Button } from '@hiresense/ui/components/button';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@hiresense/ui/components/collapsible';
import {
  Item,
  ItemContent,
  ItemDescription,
  ItemMedia,
  ItemTitle,
} from '@hiresense/ui/components/item';
import { EvidenceItem, EvidenceList, type EvidenceTone } from '@/components/evidence/evidence-item';
import { Badge } from '@/components/reui/badge';
import { CompanyLogo } from '@/features/public/company-logo';
import type { PublicJobListItem } from '@/features/public/types';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { WarningMessages } from './recommendation-run-status';

type BadgeTone = 'success-light' | 'info-light' | 'warning-light' | 'destructive-light' | 'outline';

const RELEVANCE_TONE: Record<string, BadgeTone> = {
  DIRECT_RELEVANCE: 'success-light',
  ADJACENT_RELEVANCE: 'info-light',
  LOW_RELEVANCE: 'warning-light',
  INSUFFICIENT_EVIDENCE: 'outline',
};
const AXIS_TONE: Record<string, EvidenceTone> = {
  DIRECT: 'success',
  TRANSFERABLE: 'info',
  UNRELATED: 'warning',
  UNKNOWN: 'info',
};
const REQUIREMENT_TONE: Record<string, EvidenceTone> = {
  SUPPORTED: 'success',
  PARTIAL: 'info',
  NOT_EVIDENCED: 'warning',
  CONTRADICTED: 'destructive',
  UNKNOWN: 'info',
};

function useCitationQuotes() {
  const t = useTranslations('candidate.groundedRecommendations');
  return (citations: RecommendationPublicCitation[]) =>
    citations.map((citation) => ({
      text: citation.quote,
      source: citation.source === 'RESUME' ? t('cvEvidence') : t('jobEvidence'),
    }));
}

function AxisEvidence({ title, axis }: { title: string; axis: RecommendationPublicAxis }) {
  const labels = useDomainLabels();
  const toQuotes = useCitationQuotes();
  return (
    <EvidenceItem
      requirement={title}
      quotes={toQuotes(axis.citations)}
      verdict={labels.recommendationAxis(axis.status)}
      verdictTone={AXIS_TONE[axis.status] ?? 'info'}
    />
  );
}

export function RecommendationItem({
  item,
}: {
  item: CandidateRecommendationItem<PublicJobListItem>;
}) {
  const t = useTranslations('candidate.groundedRecommendations');
  const common = useTranslations('common');
  const labels = useDomainLabels();
  const toQuotes = useCitationQuotes();
  const assessment = item.recommendation;
  const location = item.version.locations?.[0]?.displayName;
  const requirements =
    assessment.state === 'PROVISIONAL' ? [] : assessment.explanation.requirements;
  const supported = requirements.filter((requirement) => requirement.status === 'SUPPORTED').length;

  return (
    <Item className="flex-col items-stretch gap-4">
      <div className="flex items-start gap-3">
        <ItemMedia>
          <CompanyLogo
            logoUrl={item.company.logoUrl}
            name={item.company.name}
            className="size-12 shrink-0"
          />
        </ItemMedia>
        <ItemContent className="min-w-0">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
            <div className="min-w-0">
              <ItemTitle className="whitespace-normal">{item.version.title}</ItemTitle>
              <p className="truncate text-sm text-muted-foreground">{item.company.name}</p>
            </div>
            <Badge
              variant={
                assessment.state === 'PROVISIONAL'
                  ? 'outline'
                  : (RELEVANCE_TONE[assessment.relevance] ?? 'outline')
              }
              className="shrink-0"
            >
              {assessment.state === 'PROVISIONAL'
                ? t('preliminary')
                : labels.recommendationRelevance(assessment.relevance)}
            </Badge>
          </div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            {location ? (
              <span className="inline-flex items-center gap-1">
                <MapPin aria-hidden="true" className="size-3.5" />
                {location}
              </span>
            ) : null}
            {item.version.employmentType ? (
              <span className="inline-flex items-center gap-1">
                <Clock aria-hidden="true" className="size-3.5" />
                {labels.employmentType(item.version.employmentType)}
              </span>
            ) : null}
            {item.version.workplaceType ? (
              <span className="inline-flex items-center gap-1">
                <Building2 aria-hidden="true" className="size-3.5" />
                {labels.workplaceType(item.version.workplaceType)}
              </span>
            ) : null}
          </div>
          <ItemDescription className="line-clamp-2">
            {item.version.summary ?? item.version.description}
          </ItemDescription>
        </ItemContent>
      </div>
      {assessment.state === 'PROVISIONAL' ? (
        <p className="text-sm text-muted-foreground">{t('preliminaryDescription')}</p>
      ) : (
        <Collapsible className="flex flex-col gap-3">
          <CollapsibleTrigger render={<Button variant="outline" size="sm" className="w-fit" />}>
            {t('showEvidence')}
            {requirements.length ? (
              <Badge variant={supported ? 'success-light' : 'outline'}>
                {t('requirementsSummary', { supported, total: requirements.length })}
              </Badge>
            ) : null}
            <ChevronDown data-icon="inline-end" aria-hidden="true" />
          </CollapsibleTrigger>
          <CollapsibleContent className="flex flex-col gap-4">
            <EvidenceList>
              <AxisEvidence title={t('role')} axis={assessment.explanation.role} />
              <AxisEvidence
                title={t('responsibilities')}
                axis={assessment.explanation.responsibilities}
              />
              <AxisEvidence title={t('domain')} axis={assessment.explanation.domain} />
            </EvidenceList>
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <p className="text-sm font-medium">{t('requirements')}</p>
                <p className="text-xs text-muted-foreground">{t('requirementsHint')}</p>
              </div>
              {requirements.length ? (
                <EvidenceList>
                  {requirements.map((requirement, index) => (
                    <EvidenceItem
                      key={`${index}-${requirement.text}`}
                      requirement={requirement.text}
                      quotes={toQuotes(requirement.citations)}
                      verdict={labels.recommendationRequirement(requirement.status)}
                      verdictTone={REQUIREMENT_TONE[requirement.status] ?? 'info'}
                      moreLabel={common('more')}
                    >
                      <div className="flex flex-col gap-2">
                        <Badge variant="outline" className="w-fit">
                          {labels.priority(requirement.priority)}
                        </Badge>
                        <p className="text-xs text-muted-foreground">
                          {t(`requirementMeaning.${requirement.status}`)}
                        </p>
                      </div>
                    </EvidenceItem>
                  ))}
                </EvidenceList>
              ) : (
                <p className="text-sm text-muted-foreground">{t('noRequirements')}</p>
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>
      )}
      <WarningMessages codes={assessment.warnings} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
        <p className="text-xs text-muted-foreground">{t('decisionSupport')}</p>
        <Button
          nativeButton={false}
          size="sm"
          className="w-full sm:w-auto"
          render={<Link href={`/jobs/${item.id}`} />}
        >
          {t('reviewJob')}
        </Button>
      </div>
    </Item>
  );
}
