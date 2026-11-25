'use client';

import { Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import type { CandidateRecommendationRunView } from '@hiresense/types';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Button } from '@hiresense/ui/components/button';
import { Item, ItemContent, ItemMedia, ItemTitle } from '@hiresense/ui/components/item';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';

export const WARNING_MESSAGE_KEYS = {
  RECOMMENDATION_CONTEXT_OMITTED: 'warnings.contextOmitted',
  RECOMMENDATION_EMPTY_JOB_CONTEXTS: 'warnings.emptyJobContexts',
  RECOMMENDATION_PARTIAL_ASSESSMENT: 'warnings.partialAssessment',
  RECOMMENDATION_ASSESSMENT_UNAVAILABLE: 'warnings.assessmentUnavailable',
  RESUME_VERSION_NOT_CURRENT: 'warnings.resumeVersionNotCurrent',
  RESUME_PARSE_NOT_LATEST: 'warnings.resumeParseNotLatest',
  RECOMMENDATION_SOURCE_CHANGED: 'warnings.sourceChanged',
  RECOMMENDATION_CORPUS_CHANGED: 'warnings.corpusChanged',
  RECOMMENDATION_CACHE_EXPIRED: 'warnings.cacheExpired',
} as const;

export function WarningMessages({ codes }: { codes: readonly string[] }) {
  const t = useTranslations('candidate.groundedRecommendations');
  const keys = [...new Set(codes)].flatMap((code) => {
    return Object.hasOwn(WARNING_MESSAGE_KEYS, code)
      ? [WARNING_MESSAGE_KEYS[code as keyof typeof WARNING_MESSAGE_KEYS]]
      : [];
  });
  return keys.length ? (
    <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
      {keys.map((key) => (
        <li key={key}>{t(key)}</li>
      ))}
    </ul>
  ) : null;
}

/** Source résumé, index/assessment progress and run-level failure/partial/coverage notices. */
export function RecommendationRunStatus({
  run,
  processing,
  onRetry,
}: {
  run: CandidateRecommendationRunView;
  processing: boolean;
  onRetry: () => void;
}) {
  const t = useTranslations('candidate.groundedRecommendations');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const coverage = run.coverage;

  return (
    <>
      <Item variant="outline">
        <ItemMedia variant="icon">
          <Sparkles />
        </ItemMedia>
        <ItemContent>
          <ItemTitle>
            {t('resumeVersion', {
              name: run.source.resume.name,
              version: format.number(run.source.resumeVersion.versionNo),
            })}
          </ItemTitle>
        </ItemContent>
        <div
          className="flex flex-col gap-1 text-sm text-muted-foreground tabular-nums"
          role="status"
          aria-live="polite"
        >
          <div>
            {processing
              ? labels.recommendationPhase(run.phase)
              : run.status === 'FAILED'
                ? t('failedTitle')
                : t('complete')}
          </div>
          <div>
            {t('indexProgress', {
              indexed: format.number(coverage?.indexedTotal ?? 0),
              eligible: format.number(coverage?.eligibleTotal ?? 0),
            })}
          </div>
          <div>
            {t('assessmentProgress', {
              assessed: format.number(coverage?.assessedTotal ?? 0),
              retrieved: format.number(coverage?.retrievedTotal ?? 0),
            })}
          </div>
        </div>
      </Item>
      {run.status === 'FAILED' ? (
        <Alert variant="destructive">
          <AlertTitle>{t('failedTitle')}</AlertTitle>
          <AlertDescription>{t('failedDescription')}</AlertDescription>
          <Button size="sm" variant="outline" onClick={onRetry}>
            {t('retry')}
          </Button>
        </Alert>
      ) : null}
      {run.completion === 'PARTIAL' ? (
        <Alert>
          <AlertTitle>{t('partialTitle')}</AlertTitle>
          <AlertDescription>
            {t('partialDescription', {
              failed: format.number(coverage?.assessmentFailedTotal ?? 0),
              retrieved: format.number(coverage?.retrievedTotal ?? 0),
            })}
          </AlertDescription>
        </Alert>
      ) : null}
      {coverage?.truncated ? (
        <p className="text-sm text-muted-foreground tabular-nums">
          {t('shortlistCoverage', {
            retrieved: format.number(coverage.retrievedTotal),
            indexed: format.number(coverage.indexedTotal),
          })}
        </p>
      ) : null}
    </>
  );
}
