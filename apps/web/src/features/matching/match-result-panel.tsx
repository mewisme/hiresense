'use client';

import { useTranslations } from 'next-intl';
import type { ApplicationMatchRunResponse } from '@hiresense/types';
import { PolarAngleAxis, RadialBar, RadialBarChart } from 'recharts';
import { BrainCircuit, BriefcaseBusiness, GraduationCap, Play, Wrench } from 'lucide-react';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { ChartContainer } from '@hiresense/ui/components/chart';
import { Item } from '@hiresense/ui/components/item';
import { Progress } from '@hiresense/ui/components/progress';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { Tooltip, TooltipContent, TooltipTrigger } from '@hiresense/ui/components/tooltip';
import { PageEmptyState } from '@/components/page/page-empty-state';
import { StatusBadge } from '@/components/page/status-badge';
import { IconTile } from '@/components/reui/icon-tile';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { useResumeLanguageLabel } from '@/lib/resume-language-label';
import { MatchEvidenceSection } from './match-evidence-section';
import {
  ComponentCalculation,
  ComponentExplanation,
  ScoreNotice,
  componentLabelKeys,
  isLeftOut,
} from './match-score-explanations';
import { groupMatchComponents } from './score-presentation';

interface MatchResultPanelProps {
  result: ApplicationMatchRunResponse;
}

const componentIcons = {
  SKILL: Wrench,
  EXPERIENCE: BriefcaseBusiness,
  EDUCATION: GraduationCap,
} as const;

function ScoreGauge({ score, label }: { score: number; label: string }) {
  const value = Math.max(0, Math.min(100, score));
  const color =
    value >= 75 ? 'var(--success)' : value >= 50 ? 'var(--warning)' : 'var(--destructive)';
  return (
    <div className="relative mx-auto size-44 shrink-0">
      <ChartContainer config={{ score: { label, color } }} className="size-full">
        <RadialBarChart
          data={[{ name: 'score', value, fill: color }]}
          startAngle={90}
          endAngle={-270}
          innerRadius="78%"
          outerRadius="100%"
          barSize={14}
        >
          <PolarAngleAxis type="number" domain={[0, 100]} tick={false} />
          <RadialBar dataKey="value" background={{ fill: 'var(--muted)' }} cornerRadius={8} />
        </RadialBarChart>
      </ChartContainer>
    </div>
  );
}

export function MatchResultPanel({ result }: MatchResultPanelProps) {
  const t = useTranslations('matching');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const languageLabel = useResumeLanguageLabel();
  const tLanguage = useTranslations('resumeLanguage');
  const formatScore = (value: number | null) =>
    value == null
      ? '—'
      : format.number(value, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const formatDate = (value: string | null) => (value ? format.dateTime(value) : '—');
  const { groups, hasUnmappedComponents } = groupMatchComponents(result.components, {
    skillRequirementCount: result.skills.length,
  });
  const counts = {
    MATCHED: result.skills.filter((skill) => skill.status === 'MATCHED').length,
    PARTIAL: result.skills.filter((skill) => skill.status === 'PARTIAL').length,
    UNKNOWN: result.skills.filter((skill) => skill.status === 'UNKNOWN').length,
    MISSING: result.skills.filter((skill) => skill.status === 'MISSING').length,
  };
  const { MATCHED: matched, PARTIAL: partial, UNKNOWN: unknown, MISSING: missing } = counts;
  const skillSummary = t('skillSummary', {
    matched: format.number(matched),
    partial: format.number(partial),
    unknown: format.number(unknown),
    missing: format.number(missing),
  });

  return (
    <section className="flex flex-col gap-6">
      <Card>
        <CardContent className="grid items-center gap-6 py-2 md:grid-cols-[auto_minmax(0,1fr)]">
          <div className="relative">
            {result.overallScore == null ? null : (
              <ScoreGauge score={result.overallScore} label={t('overallMatch')} />
            )}
            <div
              className={
                result.overallScore == null
                  ? 'flex size-44 items-center justify-center text-center text-sm text-muted-foreground'
                  : 'pointer-events-none absolute inset-0 flex flex-col items-center justify-center'
              }
            >
              {result.overallScore == null ? (
                t('detailOverallUnavailable')
              ) : (
                <>
                  <span className="font-mono text-4xl font-bold tabular-nums tracking-tight">
                    {formatScore(result.overallScore)}
                  </span>
                  <span className="text-xs text-muted-foreground">{t('scoreOutOf100')}</span>
                </>
              )}
            </div>
          </div>
          <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted-foreground">{t('overallMatch')}</p>
              <h2 className="text-display mt-1 text-xl">{t('reviewSignalOnly')}</h2>
              <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
                {t('recruiterAlertDescription')}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <StatusBadge
                status="MATCHED"
                label={t('matchedCount', { count: format.number(matched) })}
              />
              <StatusBadge
                status="PARTIAL"
                label={t('partialCount', { count: format.number(partial) })}
              />
              {unknown > 0 ? (
                <StatusBadge
                  status="UNKNOWN"
                  label={t('unknownCount', { count: format.number(unknown) })}
                />
              ) : null}
              <StatusBadge
                status="MISSING"
                label={t('missingCount', { count: format.number(missing) })}
              />
            </div>
            <dl className="grid gap-3 border-t pt-4 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-muted-foreground">{t('runStatus')}</dt>
                <dd className="mt-1">
                  <StatusBadge
                    status={result.status}
                    label={labels.processingStatus(result.status)}
                  />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{t('completed')}</dt>
                <dd className="mt-1 font-medium">{formatDate(result.completedAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">{tLanguage('label')}</dt>
                <dd className="mt-1 font-medium">
                  {languageLabel(result.resumeParseRun.detectedLanguage)}
                </dd>
              </div>
            </dl>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('scoreBreakdown')}</CardTitle>
          <CardDescription>{t('breakdownDescription')}</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4 lg:grid-cols-3">
          {result.components.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noComponents')}</p>
          ) : (
            groups.map((group) => {
              const leftOut = isLeftOut(group);
              const statusLabel = group.notRequired
                ? t(group.code === 'SKILL' ? 'detailNoSkillRequirement' : 'detailNotRequired')
                : null;
              const Icon = componentIcons[group.code];
              return (
                <Item
                  key={group.code}
                  variant="muted"
                  role="group"
                  aria-label={`${t(componentLabelKeys[group.code])}: ${statusLabel ?? formatScore(group.score)}`}
                  className="block"
                >
                  <div className="flex items-center gap-3">
                    <IconTile
                      variant="soft"
                      size="sm"
                      className={leftOut ? 'text-muted-foreground' : undefined}
                    >
                      <Icon />
                    </IconTile>
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">
                      {t(componentLabelKeys[group.code])}
                    </span>
                    {statusLabel ? (
                      <span className="text-xs font-medium text-muted-foreground">
                        {statusLabel}
                      </span>
                    ) : (
                      <span className="font-mono text-xl font-semibold tabular-nums">
                        {formatScore(group.score)}
                      </span>
                    )}
                  </div>
                  {group.score !== null && !group.notRequired ? (
                    <Progress className="mt-3" value={Math.max(0, Math.min(100, group.score))} />
                  ) : null}
                  {leftOut ? null : (
                    <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                      <span>
                        {t('weightLabel', {
                          percent: format.number(Math.round(group.weight * 100)),
                        })}
                      </span>
                      <Tooltip>
                        <TooltipTrigger
                          render={
                            <span className="cursor-help underline decoration-dotted underline-offset-4" />
                          }
                        >
                          {t('contribution', { score: formatScore(group.weightedScore) })}
                        </TooltipTrigger>
                        <TooltipContent>{t('contributionTooltip')}</TooltipContent>
                      </Tooltip>
                    </div>
                  )}
                  <ComponentExplanation group={group} skillSummary={skillSummary} />
                  {leftOut || group.parts.length === 0 ? null : (
                    <ComponentCalculation group={group} skills={result.skills} />
                  )}
                </Item>
              );
            })
          )}
          {hasUnmappedComponents ? (
            <p className="text-xs text-muted-foreground lg:col-span-3">{t('breakdownLimited')}</p>
          ) : null}
        </CardContent>
      </Card>

      <ScoreNotice groups={groups} warnings={result.explainability.warnings} />

      <MatchEvidenceSection skills={result.skills} skillSummary={skillSummary} />
    </section>
  );
}

export function MatchResultLoading() {
  const t = useTranslations('matching');
  return (
    <div className="flex flex-col gap-6" aria-label={t('loadingAnalysis')}>
      <div className="grid gap-4 xl:grid-cols-[260px_1fr]">
        <Skeleton className="h-56" />
        <Skeleton className="h-56" />
      </div>
      <Skeleton className="h-80" />
      <div className="grid gap-4 md:grid-cols-3">
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
        <Skeleton className="h-20" />
      </div>
    </div>
  );
}

export function MatchResultEmpty({ onRun }: { onRun?: () => void }) {
  const t = useTranslations('matching');
  return (
    <PageEmptyState
      title={t('noAnalysisYet')}
      description={t('emptyRecruiterDescription')}
      icon={<BrainCircuit />}
    >
      {onRun ? (
        <Button onClick={onRun}>
          <Play />
          {t('runAnalysis')}
        </Button>
      ) : null}
    </PageEmptyState>
  );
}

export function MatchResultError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  const t = useTranslations('matching');
  return (
    <PageEmptyState title={t('unableLoadAnalysis')} description={message} className="min-h-56">
      {onRetry ? (
        <Button variant="outline" size="sm" onClick={onRetry}>
          {t('tryAgain')}
        </Button>
      ) : null}
    </PageEmptyState>
  );
}
