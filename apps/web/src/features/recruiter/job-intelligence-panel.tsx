'use client';

import { RefreshCw, Sparkles } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Separator } from '@hiresense/ui/components/separator';
import { Spinner } from '@hiresense/ui/components/spinner';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { translateProcessingError } from '@/i18n/error-registry';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import type { JobIntelligenceRun } from './types';

const WARNING_MESSAGE_KEYS = {
  LANGUAGE_UNDETERMINED: 'warningLanguageUndetermined',
  REQUIREMENTS_NOT_FOUND: 'warningRequirementsNotFound',
} as const;
type JobIntelligenceWarningKey = keyof typeof WARNING_MESSAGE_KEYS;
export function JobIntelligencePanel({
  run,
  analyzing,
  dirty,
  onAnalyze,
  onRerun,
  onApply,
}: {
  run: JobIntelligenceRun | null;
  analyzing: boolean;
  dirty: boolean;
  onAnalyze: () => void;
  onRerun: () => void;
  onApply: () => void;
}) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const output = run?.output ?? null;
  const inFlight = run != null && ['PENDING', 'PROCESSING'].includes(run.status);
  return (
    <Card>
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>{t('jobIntelligence')}</CardTitle>
              {run ? <Badge variant="outline">{labels.processingStatus(run.status)}</Badge> : null}
              {run?.stale ? <Badge variant="destructive-light">{t('stale')}</Badge> : null}
            </div>
            <CardDescription className="mt-1">{t('jobIntelligenceDescription')}</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            {run ? (
              <Button
                type="button"
                variant="outline"
                disabled={analyzing || dirty || inFlight}
                onClick={onRerun}
              >
                {analyzing || inFlight ? <Spinner /> : <RefreshCw />}
                {inFlight ? t('processing') : t('rerun')}
              </Button>
            ) : (
              <Button type="button" disabled={analyzing || dirty} onClick={onAnalyze}>
                {analyzing ? <Spinner /> : <Sparkles />}
                {t('analyzeSavedVersion')}
              </Button>
            )}
          </div>
        </div>
      </CardHeader>
      <CardContent className="flex flex-col gap-5">
        {dirty ? (
          <Alert>
            <AlertTitle>{t('saveBeforeAnalysisTitle')}</AlertTitle>
            <AlertDescription>{t('saveBeforeAnalysisDescription')}</AlertDescription>
          </Alert>
        ) : null}
        {run?.stale ? (
          <Alert>
            <AlertTitle>{t('analysisStaleTitle')}</AlertTitle>
            <AlertDescription>{t('analysisStaleDescription')}</AlertDescription>
          </Alert>
        ) : null}
        {run?.status === 'FAILED' ? (
          <Alert variant="destructive">
            <AlertTitle>{t('analysisFailed')}</AlertTitle>
            <AlertDescription>
              {translateProcessingError(
                'job-intelligence',
                run.errorCode,
                t('analysisFailedDescription'),
              )}
            </AlertDescription>
          </Alert>
        ) : null}
        {!run ? <p className="text-sm text-muted-foreground">{t('noAnalysisRun')}</p> : null}
        {run && !output && run.status !== 'FAILED' ? (
          <div
            className="flex flex-col gap-2"
            role="status"
            aria-label={t('analysisIsStatus', { status: labels.processingStatus(run.status) })}
          >
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-24 w-full" />
          </div>
        ) : null}
        {run && output ? (
          <>
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>{t('language', { language: output.detectedLanguage ?? t('unknown') })}</span>
              <span>
                {t('skillSuggestionsCount', { count: format.number(output.skills.length) })}
              </span>
            </div>
            {output.skills.length > 0 ? (
              <div className="flex flex-col gap-3">
                <div className="text-sm font-medium">{t('skillSuggestions')}</div>
                <div className="grid gap-2 lg:grid-cols-2">
                  {output.skills.map((skill) => (
                    <div
                      key={`${skill.skillId}-${skill.evidence.text}`}
                      className="flex flex-col gap-1 border-s-2 ps-3"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{skill.matchedText}</span>
                        <Badge
                          variant={skill.priority === 'REQUIRED' ? 'primary-light' : 'outline'}
                        >
                          {labels.priority(skill.priority)}
                        </Badge>
                        <span className="text-xs text-muted-foreground">
                          {t('confidencePercent', {
                            percent: format.number(Math.round(skill.confidence * 100)),
                          })}
                        </span>
                      </div>
                      <p className="text-xs leading-5 text-muted-foreground">
                        {labels.jobSourceField(skill.evidence.sourceField)}: {skill.evidence.text}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
            {(output.softSkills ?? []).length > 0 ? (
              <div className="flex flex-col gap-3">
                <div className="text-sm font-medium">{t('softSkillSuggestions')}</div>
                <div className="flex flex-wrap gap-2">
                  {(output.softSkills ?? []).map((skill) => (
                    <Badge key={`${skill.skillId}-${skill.evidence.text}`} variant="outline">
                      {skill.matchedText}
                    </Badge>
                  ))}
                </div>
              </div>
            ) : null}
            <Separator />
            <div className="grid gap-4 md:grid-cols-2">
              <SuggestionBlock
                title={t('experience')}
                value={
                  output.experience
                    ? output.experience.maxMonths == null
                      ? t('monthsOpenEnded', { min: format.number(output.experience.minMonths) })
                      : t('monthsRange', {
                          min: format.number(output.experience.minMonths),
                          max: format.number(output.experience.maxMonths),
                        })
                    : t('noStructuredSuggestion')
                }
                evidence={output.experience?.evidence.text}
              />
              <SuggestionBlock
                title={t('education')}
                value={
                  output.education?.minimumDegree
                    ? labels.educationDegree(output.education.minimumDegree)
                    : t('noStructuredSuggestion')
                }
                evidence={output.education?.evidence.text}
              />
            </div>
            {output.textRequirements.length > 0 ? (
              <>
                <Separator />
                <div className="flex flex-col gap-3">
                  <div>
                    <div className="text-sm font-medium">{t('preservedTextEvidence')}</div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t('preservedTextEvidenceDescription')}
                    </p>
                  </div>
                  <div className="flex flex-col gap-2">
                    {output.textRequirements.map((item, index) => (
                      <div
                        key={`${item.kind}-${index}`}
                        className="flex flex-col gap-2 border-s-2 ps-3"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge variant="outline">
                            {labels.jobTextRequirementKind(item.kind)}
                          </Badge>
                          <Badge variant="primary-light">{labels.priority(item.priority)}</Badge>
                          <span className="text-xs text-muted-foreground">
                            {labels.jobSourceField(item.evidence.sourceField)}
                          </span>
                        </div>
                        <p className="text-sm">{item.text}</p>
                      </div>
                    ))}
                  </div>
                </div>
              </>
            ) : null}
            {output.warnings.length > 0 ? (
              <Alert>
                <AlertTitle>{t('parserWarnings')}</AlertTitle>
                <AlertDescription>
                  {[...new Set(output.warnings)]
                    .map((warning) =>
                      t(
                        WARNING_MESSAGE_KEYS[warning as JobIntelligenceWarningKey] ??
                          'warningAnalysisLimited',
                      ),
                    )
                    .join(' ')}
                </AlertDescription>
              </Alert>
            ) : null}
            <div className="flex justify-end">
              <Button type="button" variant="outline" disabled={run.stale} onClick={onApply}>
                {t('applySuggestions')}
              </Button>
            </div>
          </>
        ) : null}
      </CardContent>
    </Card>
  );
}

function SuggestionBlock({
  title,
  value,
  evidence,
}: {
  title: string;
  value: string;
  evidence?: string;
}) {
  return (
    <div className="flex flex-col gap-1 border-s-2 ps-3">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      <div className="text-sm font-medium">{value}</div>
      {evidence ? <p className="text-xs leading-5 text-muted-foreground">{evidence}</p> : null}
    </div>
  );
}
