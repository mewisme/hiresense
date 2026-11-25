'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { Check, MoveRight } from 'lucide-react';
import type {
  ResumeAnalysisPart,
  ResumeAnalysisProgress as ResumeAnalysisProgressValue,
  ResumeAnalysisStage,
} from '@hiresense/types';
import { Progress } from '@hiresense/ui/components/progress';
import { Spinner } from '@hiresense/ui/components/spinner';
import { cn } from '@hiresense/ui/lib/utils';
import { Frame, FrameHeader, FramePanel } from '@/components/reui/frame';
import { IconTile } from '@/components/reui/icon-tile';
import {
  Stepper,
  StepperDescription,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperTitle,
} from '@/components/reui/stepper';

const STAGES: readonly ResumeAnalysisStage[] = ['READING', 'ANALYZING', 'SAVING'];

const STAGE_LABEL_KEYS = {
  READING: 'analysisProgressStepReading',
  ANALYZING: 'analysisProgressStepAnalyzing',
  SAVING: 'analysisProgressStepSaving',
} as const satisfies Record<ResumeAnalysisStage, string>;

const STAGE_DESCRIPTION_KEYS = {
  READING: 'analysisProgressDescReading',
  ANALYZING: 'analysisProgressDescAnalyzing',
  SAVING: 'analysisProgressDescSaving',
} as const satisfies Record<ResumeAnalysisStage, string>;

const PARTS: readonly ResumeAnalysisPart[] = [
  'STRUCTURE',
  'EXPERIENCE',
  'SKILLS',
  'PROFILE',
  'EXTRA',
];

const PART_KEYS = {
  STRUCTURE: {
    title: 'analysisPartStructureTitle',
    description: 'analysisPartStructureDesc',
    found: 'analysisFoundStructure',
  },
  EXPERIENCE: {
    title: 'analysisPartExperienceTitle',
    description: 'analysisPartExperienceDesc',
    found: 'analysisFoundExperience',
  },
  SKILLS: {
    title: 'analysisPartSkillsTitle',
    description: 'analysisPartSkillsDesc',
    found: 'analysisFoundSkills',
  },
  PROFILE: {
    title: 'analysisPartProfileTitle',
    description: 'analysisPartProfileDesc',
    found: 'analysisFoundProfile',
  },
  EXTRA: {
    title: 'analysisPartExtraTitle',
    description: 'analysisPartExtraDesc',
    found: 'analysisFoundExtra',
  },
} as const satisfies Record<
  ResumeAnalysisPart,
  { title: string; description: string; found: string }
>;

// Step tiles (c-stepper-19): a check tile when finished, a spinning ring while running, a dashed ring ahead.
const completedTile = (
  <IconTile
    variant="frame"
    size="sm"
    className="border-transparent bg-primary-soft text-primary [--icon-tile-size:--spacing(8.5)] after:border-primary/20 after:bg-primary-soft"
    aria-hidden="true"
  >
    <Check />
  </IconTile>
);

function RingTile({ spin = false }: { spin?: boolean }) {
  return (
    <IconTile
      variant="frame"
      size="sm"
      className="border-transparent bg-input/50 [--icon-tile-size:--spacing(8.5)] after:border-brand/30 after:bg-background"
      aria-hidden="true"
    >
      <svg viewBox="0 0 16 16" fill="none" strokeWidth="1.6">
        <circle
          cx="8"
          cy="8"
          r="7"
          pathLength={44}
          strokeDasharray="3 1"
          className="stroke-ring/50"
        />
        {spin ? (
          <circle
            cx="8"
            cy="8"
            r="7"
            pathLength={44}
            strokeDasharray="17 27"
            strokeDashoffset="14.4"
            className="origin-center stroke-success motion-safe:animate-spin"
          />
        ) : null}
      </svg>
    </IconTile>
  );
}

const STEP_INDICATORS = {
  completed: completedTile,
  inactive: <RingTile />,
  loading: <RingTile spin />,
};

interface LogEntry {
  key: string;
  state: 'done' | 'running';
  title: string;
  detail?: string;
}

/**
 * Product-facing progress of a CV analysis run: queued, then reading, analyzing and saving.
 * Renders nothing for runs that are neither waiting nor processing.
 */
export function ResumeAnalysisProgress({
  status,
  progress,
  compact = false,
  className,
}: {
  status: string;
  progress: ResumeAnalysisProgressValue | null;
  compact?: boolean;
  className?: string;
}) {
  const t = useTranslations('resumeProfile');
  const format = useFormatter();
  if (status !== 'PENDING' && status !== 'PROCESSING') return null;

  const active = status === 'PROCESSING' ? progress : null;
  const percent = active ? Math.min(100, Math.max(0, Math.round(active.percent))) : 0;
  const currentIndex = active ? STAGES.indexOf(active.stage) : -1;
  const stepLabel = active ? t(STAGE_LABEL_KEYS[active.stage]) : t('analysisProgressQueued');
  const completedParts = active?.completedParts ?? [];
  const doneCount = active?.stage === 'SAVING' ? PARTS.length : completedParts.length;

  if (compact) {
    return (
      <div className={cn('flex min-w-0 items-center gap-2', className)}>
        <Spinner className="size-3 shrink-0" />
        <span aria-live="polite" className="truncate text-xs text-muted-foreground">
          {active?.stage === 'ANALYZING'
            ? t('analysisProgressCompactParts', {
                label: stepLabel,
                done: doneCount,
                total: PARTS.length,
              })
            : stepLabel}
        </span>
        {active ? (
          <>
            <Progress
              value={percent}
              aria-label={t('analysisProgressLabel')}
              className="w-16 shrink-0 flex-nowrap gap-0 sm:w-24"
            />
            <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
              {t('analysisProgressPercent', { percent })}
            </span>
          </>
        ) : null}
      </div>
    );
  }

  // The streaming detail log: every finished piece is appended in the order it finished.
  const log: LogEntry[] = [];
  if (active && active.stage !== 'READING')
    log.push({ key: 'read', state: 'done', title: t('analysisLogReadDone') });
  const orderedParts =
    active?.stage === 'SAVING'
      ? [...completedParts, ...PARTS.filter((part) => !completedParts.includes(part))]
      : completedParts;
  for (const part of orderedParts) {
    const count = active?.partCounts?.[part];
    log.push({
      key: part,
      state: 'done',
      title: t(PART_KEYS[part].title),
      detail:
        count === undefined ? t(PART_KEYS[part].description) : t(PART_KEYS[part].found, { count }),
    });
  }
  if (!active) {
    log.push({ key: 'queued', state: 'running', title: t('analysisProgressDescQueued') });
  } else if (active.stage === 'READING') {
    log.push({ key: 'reading', state: 'running', title: t('analysisProgressDescReading') });
  } else if (active.stage === 'ANALYZING') {
    const remaining = PARTS.filter((part) => !completedParts.includes(part));
    if (remaining.length > 0)
      log.push({
        key: 'analyzing',
        state: 'running',
        title: t('analysisLogRunning', {
          parts: format.list(
            remaining.map((part) => t(PART_KEYS[part].title)),
            { type: 'conjunction' },
          ),
        }),
      });
  } else {
    log.push({ key: 'saving', state: 'running', title: t('analysisProgressDescSaving') });
  }

  return (
    <Stepper
      value={currentIndex + 1}
      indicators={STEP_INDICATORS}
      className={cn('@container w-full min-w-0', className)}
      aria-label={t('analysisProgressLabel')}
    >
      <Frame variant="ghost" spacing="sm" className="bg-muted dark:bg-input/50">
        {/* Titles show from @xl; below that only the tiles remain (names stay as sr-only text and in the log). */}
        <FrameHeader className="px-2.75 py-1">
          <StepperNav>
            {STAGES.map((stage, index) => {
              const step = index + 1;
              return (
                <StepperItem key={stage} step={step} loading className="min-w-0 not-last:flex-auto">
                  <div className="flex min-w-0 items-center gap-2">
                    <StepperIndicator className="size-8.5 overflow-visible bg-transparent data-[state=active]:bg-transparent data-[state=completed]:bg-transparent" />
                    <div className="flex min-w-0 flex-col text-start @max-xl:sr-only">
                      <StepperTitle className="truncate leading-5">
                        {t(STAGE_LABEL_KEYS[stage])}
                      </StepperTitle>
                      <StepperDescription className="truncate text-xs">
                        {t(STAGE_DESCRIPTION_KEYS[stage])}
                      </StepperDescription>
                    </div>
                  </div>
                  {step < STAGES.length ? (
                    <span
                      aria-hidden="true"
                      className="flex flex-1 justify-center px-1.5 text-ring/80"
                    >
                      <MoveRight className="size-3.5 shrink-0 rtl:rotate-180" />
                    </span>
                  ) : null}
                </StepperItem>
              );
            })}
          </StepperNav>
        </FrameHeader>

        <FramePanel>
          <div className="mb-2 flex items-center justify-between gap-3">
            <span className="text-xs font-medium text-muted-foreground">
              {t('analysisLogTitle')}
            </span>
            <span aria-hidden="true" className="text-xs text-muted-foreground tabular-nums">
              {t('analysisProgressPercent', { percent })}
            </span>
          </div>
          <ol
            role="log"
            aria-live="polite"
            aria-label={t('analysisLogTitle')}
            className="flex min-w-0 flex-col gap-2"
          >
            {log.map((entry) => (
              <li
                key={entry.key}
                className="flex min-w-0 items-start gap-2 motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1 motion-safe:duration-300"
              >
                <span
                  aria-hidden="true"
                  className="mt-[3px] flex size-3.5 shrink-0 items-center justify-center"
                >
                  {entry.state === 'done' ? (
                    <span className="flex size-3.5 items-center justify-center rounded-full border border-success bg-success-soft text-success-text">
                      <Check className="size-2.5" strokeWidth={2.88} />
                    </span>
                  ) : (
                    <Spinner className="size-3.5" />
                  )}
                </span>
                <div className="flex min-w-0 flex-1 flex-col">
                  <span
                    className={cn(
                      'text-sm leading-5 break-words',
                      entry.state === 'done' ? 'text-foreground' : 'text-muted-foreground',
                    )}
                  >
                    {entry.title}
                  </span>
                  {entry.detail ? (
                    <span className="text-xs break-words text-muted-foreground">
                      {entry.detail}
                    </span>
                  ) : null}
                </div>
              </li>
            ))}
          </ol>
        </FramePanel>
      </Frame>
    </Stepper>
  );
}
