import type { Metadata } from 'next';
import { getTranslations } from 'next-intl/server';
import { SettingsView } from '@/features/candidate/settings-view';

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations('metadata.candidate.settings');
  return { title: t('title') };
}

export default function CandidateSettingsPage() {
  return <SettingsView />;
}
