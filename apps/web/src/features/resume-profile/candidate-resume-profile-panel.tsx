'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { ChevronDown, ChevronUp, Pencil } from 'lucide-react';
import { Badge } from '@/components/reui/badge';
import { Button } from '@hiresense/ui/components/button';
import { Item, ItemContent, ItemDescription, ItemTitle } from '@hiresense/ui/components/item';
import { Skeleton } from '@hiresense/ui/components/skeleton';
import { ResumeProfileEditor } from './resume-profile-editor';
import { ResumeProfileView } from './resume-profile-view';
import type { CandidateResumeProfileView } from './types';
import { useResumeProfileResource } from './use-resume-profile-resource';

function ProfileBody({
  resumeId,
  versionId,
  parseRunId,
}: {
  resumeId: string;
  versionId: string;
  parseRunId: string;
}) {
  const t = useTranslations('resumeProfile');
  const [saves, setSaves] = useState(0);
  const [editing, setEditing] = useState(false);
  // A newer parse run arriving while the candidate edits is deferred: the loaded snapshot
  // and the editor stay put, and the new run is applied once editing ends.
  const [displayedParseRunId, setDisplayedParseRunId] = useState(parseRunId);
  if (!editing && displayedParseRunId !== parseRunId) setDisplayedParseRunId(parseRunId);
  const { loading, data, error } = useResumeProfileResource<CandidateResumeProfileView>(
    `/api/resumes/${resumeId}/versions/${versionId}/profile`,
    `${displayedParseRunId}:${saves}`,
    t('loadError'),
  );

  if (loading) return <Skeleton className="h-32 w-full" aria-busy="true" />;
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {error}
      </p>
    );
  if (data?.status !== 'READY')
    return <p className="text-sm text-muted-foreground">{t('candidateUnavailable')}</p>;

  if (editing)
    return (
      <ResumeProfileEditor
        resumeId={resumeId}
        versionId={versionId}
        profile={data.profile}
        onCancel={() => setEditing(false)}
        onSaved={() => {
          setEditing(false);
          setSaves((value) => value + 1);
        }}
      />
    );

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {data.corrected ? <Badge variant="outline">{t('correctedBadge')}</Badge> : <span />}
        <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
          <Pencil />
          {t('edit')}
        </Button>
      </div>
      <ResumeProfileView profile={data.profile} />
    </div>
  );
}

/** Collapsed by default so the profile is only fetched when the candidate opens it. */
export function CandidateResumeProfilePanel({
  resumeId,
  versionId,
  parseRunId,
}: {
  resumeId: string;
  versionId: string;
  parseRunId: string;
}) {
  const t = useTranslations('resumeProfile');
  const [open, setOpen] = useState(false);

  return (
    <Item variant="outline" className="flex-col items-stretch gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ItemContent>
          <ItemTitle>{t('candidateTitle')}</ItemTitle>
          <ItemDescription>{t('candidateDescription')}</ItemDescription>
        </ItemContent>
        <Button
          size="sm"
          variant="outline"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          {open ? <ChevronUp /> : <ChevronDown />}
          {open ? t('hide') : t('show')}
        </Button>
      </div>
      {open ? (
        <ProfileBody resumeId={resumeId} versionId={versionId} parseRunId={parseRunId} />
      ) : null}
    </Item>
  );
}
