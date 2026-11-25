'use client';

import type { CvJobInsight, CvJobInsightsView, RecruiterCvJobInsightsView } from '@hiresense/types';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import Link from 'next/link';
import { ChevronDown, Sparkles } from 'lucide-react';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@hiresense/ui/components/collapsible';
import { EvidenceItem, EvidenceList, type EvidenceTone } from '@/components/evidence/evidence-item';
import { Badge } from '@/components/reui/badge';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Spinner } from '@hiresense/ui/components/spinner';

type Audience = 'candidate' | 'recruiter';

export interface CvJobInsightsPanelProps {
  view: CvJobInsightsView | RecruiterCvJobInsightsView | null;
  audience: Audience;
  /** `preview` = before applying; `submitted` = based on the CV already submitted. */
  context: 'preview' | 'submitted';
  /** Render without its own Card (used inside another CardContent). */
  embedded?: boolean;
  loading?: boolean;
  /** Message when reading the status itself failed; `onReload` retries the GET only. */
  loadError?: string | null;
  onReload?: () => void;
  /** Starts (or retries) the shared assessment. Omitted when the viewer may not request one. */
  onRequest?: () => void;
  requesting?: boolean;
}

const LIMITS = {
  candidate: { strengths: 3, related: 2, clarifications: 3 },
  recruiter: { strengths: 5, related: 3, clarifications: 5 },
} as const;

function isRecruiterView(
  view: CvJobInsightsView | RecruiterCvJobInsightsView,
): view is RecruiterCvJobInsightsView {
  return 'requirements' in view;
}

function targetKey(insight: CvJobInsight): string {
  return insight.target.kind === 'REQUIREMENT'
    ? `R:${insight.target.text}`
    : `A:${insight.target.axis}`;
}

/** A PARTIAL requirement appears as a related strength and a clarification: show it once. */
function prepareLists(view: CvJobInsightsView, audience: Audience) {
  const limits = LIMITS[audience];
  const mergedKeys = new Set(
    view.relatedStrengths.filter((item) => item.code === 'REQUIREMENT_PARTIAL').map(targetKey),
  );
  const clarifications = view.clarifications.filter(
    (item) => !(item.code === 'REQUIREMENT_PARTIAL' && mergedKeys.has(targetKey(item))),
  );
  return {
    strengths: view.strengths.slice(0, limits.strengths),
    related: view.relatedStrengths.slice(0, limits.related),
    clarifications: clarifications.slice(0, limits.clarifications),
  };
}

function useQuotes() {
  const t = useTranslations('matching.insights');
  return (citations: CvJobInsight['citations']) =>
    citations.map((citation) => ({
      text: citation.quote,
      source: t(citation.source === 'RESUME' ? 'quoteResume' : 'quoteJob'),
    }));
}

type InsightGroupKind = 'strengths' | 'related' | 'clarifications';

const GROUP_TONE: Record<InsightGroupKind, EvidenceTone> = {
  strengths: 'success',
  related: 'info',
  clarifications: 'warning',
};

function InsightItem({
  insight,
  audience,
  kind,
}: {
  insight: CvJobInsight;
  audience: Audience;
  kind: InsightGroupKind;
}) {
  const t = useTranslations('matching.insights');
  const toQuotes = useQuotes();
  const target =
    insight.target.kind === 'REQUIREMENT' ? insight.target.text : t(`axis.${insight.target.axis}`);
  const sentence = t(`${audience}.${insight.code}`, { target });
  const verdict = t(
    kind === 'strengths'
      ? 'strengthsTitle'
      : kind === 'related'
        ? 'relatedTitle'
        : audience === 'recruiter'
          ? 'clarificationsTitleRecruiter'
          : 'clarificationsTitle',
  );
  const priority =
    insight.target.kind === 'REQUIREMENT' && insight.target.priority !== 'UNSPECIFIED'
      ? insight.target.priority
      : null;
  return (
    <EvidenceItem
      requirement={sentence}
      quotes={toQuotes(insight.citations)}
      verdict={verdict}
      verdictTone={GROUP_TONE[kind]}
      quotesLabel={t('showEvidence')}
      badges={
        priority ? (
          <Badge variant="outline">{t(priority === 'REQUIRED' ? 'required' : 'preferred')}</Badge>
        ) : null
      }
    />
  );
}

const REQUIREMENT_TONE: Record<string, EvidenceTone> = {
  SUPPORTED: 'success',
  PARTIAL: 'info',
  NOT_EVIDENCED: 'warning',
  CONTRADICTED: 'destructive',
  UNKNOWN: 'info',
};

function RequirementDetails({ view }: { view: RecruiterCvJobInsightsView }) {
  const t = useTranslations('matching.insights');
  const toQuotes = useQuotes();
  if (view.requirements.length === 0) return null;
  return (
    <Collapsible className="border-t pt-3">
      <CollapsibleTrigger className="group flex w-full items-center justify-between gap-2 rounded-md text-left text-xs font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
        {t('requirementsToggle', { count: view.requirements.length })}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent className="pt-3">
        <EvidenceList>
          {view.requirements.map((requirement, index) => (
            <EvidenceItem
              key={`${requirement.text}-${index}`}
              requirement={requirement.text}
              quotes={toQuotes(requirement.citations)}
              verdict={t(`requirementStatus.${requirement.status}`)}
              verdictTone={REQUIREMENT_TONE[requirement.status] ?? 'info'}
              quotesLabel={t('showEvidence')}
              badges={
                requirement.priority !== 'UNSPECIFIED' ? (
                  <Badge variant="outline">
                    {t(requirement.priority === 'REQUIRED' ? 'required' : 'preferred')}
                  </Badge>
                ) : null
              }
            />
          ))}
        </EvidenceList>
      </CollapsibleContent>
    </Collapsible>
  );
}

export function CvJobInsightsPanel({
  view,
  audience,
  context,
  embedded = false,
  loading = false,
  loadError = null,
  onReload,
  onRequest,
  requesting = false,
}: CvJobInsightsPanelProps) {
  const t = useTranslations('matching.insights');
  const status = view?.status ?? 'NOT_REQUESTED';
  const titleKey =
    audience === 'recruiter'
      ? 'titleRecruiter'
      : context === 'submitted'
        ? 'titleSubmitted'
        : 'titlePreview';

  const requestButton = (label: string, outline = true) =>
    onRequest ? (
      <Button
        type="button"
        variant={outline ? 'outline' : 'default'}
        className={embedded ? 'w-full' : undefined}
        size={embedded ? 'default' : 'sm'}
        disabled={requesting}
        onClick={onRequest}
      >
        {requesting ? <Spinner /> : <Sparkles />}
        {label}
      </Button>
    ) : null;

  let body: ReactNode;
  if (loading) {
    body = (
      <div role="status" className="flex flex-col gap-2">
        <span className="sr-only">{t('loading')}</span>
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  } else if (loadError) {
    body = (
      <Alert variant="destructive" role="alert">
        <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
          <span>{loadError}</span>
          {onReload ? (
            <Button type="button" variant="outline" size="sm" onClick={onReload}>
              {t('reload')}
            </Button>
          ) : null}
        </AlertDescription>
      </Alert>
    );
  } else if (status === 'NOT_REQUESTED') {
    body = (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">
          {t(onRequest ? `${audience}.notRequested` : `${audience}.notRequestedReadOnly`)}
        </p>
        {requestButton(t(audience === 'recruiter' ? 'requestRecruiter' : 'requestCandidate'))}
      </div>
    );
  } else if (status === 'WAITING_FOR_CV') {
    body = (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{t(`${audience}.waitingForCv`)}</p>
        {audience === 'candidate' ? (
          <Button
            nativeButton={false}
            variant="outline"
            size="sm"
            render={<Link href="/candidate/resumes" />}
          >
            {t('manageResumes')}
          </Button>
        ) : null}
      </div>
    );
  } else if (status === 'PENDING' || status === 'PROCESSING') {
    body = (
      <div role="status" className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{t('inProgress')}</p>
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="h-4 w-1/2" />
      </div>
    );
  } else if (status === 'UNAVAILABLE') {
    body = (
      <div className="flex flex-col gap-2">
        <p className="text-sm text-muted-foreground">{t(`${audience}.unavailable`)}</p>
        {requestButton(t('tryAgain'))}
      </div>
    );
  } else if (status === 'FAILED') {
    body = (
      <div className="flex flex-col gap-2" role="alert">
        <p className="text-sm text-muted-foreground">{t(`${audience}.failed`)}</p>
        {view?.canRetry ? requestButton(t('tryAgain')) : null}
      </div>
    );
  } else if (view) {
    const lists = prepareLists(view, audience);
    const hasPositives = lists.strengths.length > 0 || lists.related.length > 0;
    body = (
      <div className="flex flex-col gap-4">
        {!hasPositives ? (
          <p className="text-sm text-muted-foreground">{t(`${audience}.noStrengths`)}</p>
        ) : null}
        <EvidenceList>
          {lists.strengths.map((item, index) => (
            <InsightItem
              key={`s-${item.code}-${targetKey(item)}-${index}`}
              insight={item}
              audience={audience}
              kind="strengths"
            />
          ))}
          {lists.related.map((item, index) => (
            <InsightItem
              key={`r-${item.code}-${targetKey(item)}-${index}`}
              insight={item}
              audience={audience}
              kind="related"
            />
          ))}
          {lists.clarifications.map((item, index) => (
            <InsightItem
              key={`c-${item.code}-${targetKey(item)}-${index}`}
              insight={item}
              audience={audience}
              kind="clarifications"
            />
          ))}
        </EvidenceList>
        {view.coverage === 'LIMITED' || view.notices.includes('SOURCE_LIMITED') ? (
          <p className="text-xs text-muted-foreground">{t('limitedNotice')}</p>
        ) : null}
        {isRecruiterView(view) ? <RequirementDetails view={view} /> : null}
        <p className="border-t pt-3 text-xs text-muted-foreground">
          {t(audience === 'recruiter' ? 'disclaimerRecruiter' : 'disclaimerCandidate')}
          {audience === 'candidate' && context === 'submitted' ? ` ${t('submittedNote')}` : ''}
        </p>
      </div>
    );
  } else {
    body = null;
  }

  // Inside another card, a not-yet-requested summary is just the action; no extra heading.
  if (embedded) {
    const compact = !loading && !loadError && status === 'NOT_REQUESTED';
    return (
      <div className="flex flex-col gap-2" data-testid="cv-job-insights">
        {compact ? null : <h3 className="text-sm font-medium">{t(titleKey)}</h3>}
        {body}
      </div>
    );
  }

  return (
    <Card data-testid="cv-job-insights">
      <CardHeader>
        <CardTitle>{t(titleKey)}</CardTitle>
        <CardDescription>
          {t(audience === 'recruiter' ? 'descriptionRecruiter' : 'descriptionCandidate')}
        </CardDescription>
      </CardHeader>
      <CardContent>{body}</CardContent>
    </Card>
  );
}
