'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Eye, FileText, RefreshCw } from 'lucide-react';
import {
  Attachment,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from '@hiresense/ui/components/attachment';
import { Button } from '@hiresense/ui/components/button';
import { Item, ItemContent, ItemTitle } from '@hiresense/ui/components/item';
import { Spinner } from '@hiresense/ui/components/spinner';
import { StatusBadge } from '@/components/page/status-badge';
import { Badge } from '@/components/reui/badge';
import { FramePanel } from '@/components/reui/frame';
import { CandidateResumeProfilePanel } from '@/features/resume-profile/candidate-resume-profile-panel';
import { ResumeAnalysisProgress } from '@/features/resume-profile/resume-analysis-progress';
import type { ResumeListItem, ResumeParseRunItem } from '@/features/candidate/types';
import { translateProcessingError } from '@/i18n/error-registry';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import { useResumeLanguageLabel } from '@/lib/resume-language-label';
import { ResumeManagerDialog } from './resume-manager-dialog';
import { resumeWarningNoticeKeys } from './resume-warning-notices';

export function isParseActive(run: ResumeParseRunItem | null | undefined): boolean {
  return run?.status === 'PENDING' || run?.status === 'PROCESSING';
}

/**
 * Keeps the extracted-profile panel (and any open editor draft) mounted while a re-analysis is
 * pending/processing: it keeps showing the last succeeded run until a newer one succeeds.
 */
function ResumeProfileSlot({
  resumeId,
  versionId,
  parseRun,
}: {
  resumeId: string;
  versionId: string;
  parseRun: ResumeParseRunItem | null | undefined;
}) {
  const [stableRunId, setStableRunId] = useState<string | null>(
    parseRun?.status === 'SUCCEEDED' ? parseRun.id : null,
  );
  if (parseRun?.status === 'SUCCEEDED' && stableRunId !== parseRun.id) setStableRunId(parseRun.id);
  if (!stableRunId) return null;
  return (
    <CandidateResumeProfilePanel
      resumeId={resumeId}
      versionId={versionId}
      parseRunId={stableRunId}
    />
  );
}

/** One résumé as a Frame panel: header + actions, current file, analysis summary, extracted profile. */
export function ResumeCard({
  resume,
  parseRun,
  reparsing,
  onReparse,
  onChanged,
}: {
  resume: ResumeListItem;
  parseRun: ResumeParseRunItem | null | undefined;
  reparsing: boolean;
  onReparse: () => void;
  onChanged: () => Promise<void>;
}) {
  const t = useTranslations('candidate');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const languageLabel = useResumeLanguageLabel();
  const intelligence = parseRun?.result?.intelligence;
  const parseInFlight = isParseActive(parseRun);

  return (
    <FramePanel className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <FileText className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 wrap-break-word">{resume.name}</span>
          </div>
          <p className="text-sm text-muted-foreground">
            {resume.currentVersion
              ? t('resumesCurrentVersion', {
                  version: resume.currentVersion.versionNo,
                  filename: resume.currentVersion.file.originalFilename,
                })
              : t('resumesNoCurrentVersion')}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {resume.isDefault ? (
            <Badge variant="primary-light">{t('resumesDefaultBadge')}</Badge>
          ) : (
            <Badge variant="outline">{t('resumesResumeBadge')}</Badge>
          )}
          {resume.currentVersionId ? (
            <Button
              size="sm"
              variant="outline"
              disabled={reparsing || parseInFlight}
              onClick={onReparse}
            >
              {reparsing ? <Spinner /> : <RefreshCw />}
              {parseRun ? t('resumesReparse') : t('resumesParse')}
            </Button>
          ) : null}
          <ResumeManagerDialog resume={resume} onChanged={onChanged} />
        </div>
      </div>
      {resume.currentVersion ? (
        <>
          <Attachment className="w-full">
            <AttachmentMedia>
              <FileText />
            </AttachmentMedia>
            <AttachmentContent>
              <AttachmentTitle>{resume.currentVersion.file.originalFilename}</AttachmentTitle>
              <AttachmentDescription>
                {t('resumesVersionLine', {
                  version: resume.currentVersion.versionNo,
                  size: format.number(Number(resume.currentVersion.file.sizeBytes)),
                  date: format.date(resume.currentVersion.createdAt),
                })}
              </AttachmentDescription>
            </AttachmentContent>
            <AttachmentActions>
              <Button
                nativeButton={false}
                size="icon-sm"
                variant="ghost"
                aria-label={t('managerPreviewAria', { version: resume.currentVersion.versionNo })}
                render={
                  <Link
                    href={`/candidate/resumes/${resume.id}/versions/${resume.currentVersion.id}/preview`}
                  />
                }
              >
                <Eye />
              </Button>
            </AttachmentActions>
          </Attachment>
          {parseRun ? (
            <Item variant="outline" className="flex-col items-stretch gap-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <ItemContent>
                  <ItemTitle>{t('resumesIntelligenceTitle')}</ItemTitle>
                </ItemContent>
                <StatusBadge
                  status={parseRun.status}
                  label={labels.processingStatus(parseRun.status)}
                />
              </div>
              {resumeWarningNoticeKeys(intelligence?.warnings).map((noticeKey) => (
                <p key={noticeKey} role="note" className="text-sm text-muted-foreground">
                  {t(noticeKey)}
                </p>
              ))}
              {parseInFlight && intelligence ? (
                <ResumeAnalysisProgress status={parseRun.status} progress={parseRun.progress} />
              ) : null}
              {intelligence ? (
                <dl className="grid gap-3 sm:grid-cols-3">
                  <div className="flex flex-col gap-1">
                    <dt className="text-xs text-muted-foreground">{t('resumesLanguageLabel')}</dt>
                    <dd className="text-sm font-medium">
                      {languageLabel(parseRun.detectedLanguage)}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-1">
                    <dt className="text-xs text-muted-foreground">{t('resumesExperienceLabel')}</dt>
                    <dd className="text-sm font-medium tabular-nums">
                      {t('resumesMonthsCount', {
                        count: format.number(intelligence.experienceSummary.uniqueMonths),
                      })}
                    </dd>
                  </div>
                  <div className="flex flex-col gap-1">
                    <dt className="text-xs text-muted-foreground">{t('resumesSectionsLabel')}</dt>
                    <dd className="text-sm font-medium tabular-nums">
                      {format.number(intelligence.sections.length)}
                    </dd>
                  </div>
                </dl>
              ) : parseRun.status === 'FAILED' ? (
                <p className="text-sm text-muted-foreground">
                  {translateProcessingError('resume', parseRun.errorCode, t('resumesParseFailed'))}
                </p>
              ) : parseInFlight ? (
                <ResumeAnalysisProgress status={parseRun.status} progress={parseRun.progress} />
              ) : (
                <p className="text-sm text-muted-foreground">{t('resumesLegacyParser')}</p>
              )}
            </Item>
          ) : null}
          <ResumeProfileSlot
            key={resume.currentVersion.id}
            resumeId={resume.id}
            versionId={resume.currentVersion.id}
            parseRun={parseRun}
          />
        </>
      ) : null}
    </FramePanel>
  );
}
