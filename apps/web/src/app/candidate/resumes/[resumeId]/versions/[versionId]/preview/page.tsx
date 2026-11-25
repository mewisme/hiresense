import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { ResumePreviewView } from '@/features/candidate/resume-preview-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.resumePreview');
  return { title: t('title') };
}

export default async function CandidateResumePreviewPage({
  params,
}: {
  params: Promise<{ resumeId: string; versionId: string }>;
}) {
  const { resumeId, versionId } = await params;
  return <ResumePreviewView resumeId={resumeId} versionId={versionId} />;
}
