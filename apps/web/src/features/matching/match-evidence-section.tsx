'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { EvidenceItem, EvidenceList, type EvidenceTone } from '@/components/evidence/evidence-item';
import { CategoryFilter } from '@/components/reui/category-filter';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { toPercent, type Formatters, type MatchSkill } from './match-score-explanations';

const skillStatusKeys: Record<
  string,
  'statusMatched' | 'statusPartial' | 'statusUnknown' | 'statusMissing'
> = {
  MATCHED: 'statusMatched',
  PARTIAL: 'statusPartial',
  UNKNOWN: 'statusUnknown',
  MISSING: 'statusMissing',
};

/** Confidence arrives as a decimal string in 0..1 (or already 0..100). */
function confidencePercent(format: Formatters, value: string | null): string | null {
  if (value == null) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return null;
  return format.number(Math.round(Math.max(0, parsed <= 1 ? parsed * 100 : parsed)));
}

export const statusTone: Record<string, string> = {
  MATCHED: 'bg-success',
  PARTIAL: 'bg-warning',
  UNKNOWN: 'bg-muted-foreground/40',
  MISSING: 'bg-destructive',
};

const verdictTone: Record<string, EvidenceTone> = {
  MATCHED: 'success',
  PARTIAL: 'warning',
  UNKNOWN: 'info',
  MISSING: 'destructive',
};

/** One job skill requirement and the résumé evidence for it, as the shared EvidenceItem. */
function SkillEvidenceItem({ skill }: { skill: MatchSkill }) {
  const t = useTranslations('matching');
  const common = useTranslations('common');
  const format = useAppFormatters();
  const confidence = confidencePercent(format, skill.resumeSkill?.confidence ?? null);
  const source =
    skill.signal === 'SEMANTIC'
      ? skill.similarityScore != null
        ? t('detailSourceSemantic', { percent: toPercent(format, skill.similarityScore) })
        : t('detailSourceSemanticNoScore')
      : skill.status === 'MATCHED'
        ? t('detailSourceExact')
        : null;
  const meta = [
    source,
    confidence != null ? t('detailResumeConfidence', { percent: confidence }) : null,
  ]
    .filter((item): item is string => item != null)
    .join(' · ');
  const quotes = skill.evidenceText
    ? [
        {
          text: skill.evidenceText,
          source: [skill.resumeSkill?.name, meta].filter(Boolean).join(' · ') || undefined,
        },
      ]
    : [];
  const fallback = skill.evidenceText
    ? null
    : skill.status === 'UNKNOWN'
      ? t('skillUnknownRecruiter')
      : skill.status === 'MISSING'
        ? t('skillMissingRecruiter')
        : t('skillNoEvidence');

  return (
    <EvidenceItem
      requirement={skill.requirement.name}
      quotes={quotes}
      verdict={t(skillStatusKeys[skill.status] ?? 'skillNoEvidence')}
      verdictTone={verdictTone[skill.status] ?? 'info'}
      moreLabel={common('more')}
    >
      <div className="flex flex-col gap-2 text-muted-foreground">
        {fallback ? <p>{fallback}</p> : null}
        <p className="text-xs">
          {skill.requirement.isRequired ? t('requiredBadge') : t('preferredBadge')}
          {' · '}
          {skill.requirement.minExperienceMonths != null
            ? `${t('minExperience', {
                months: format.number(skill.requirement.minExperienceMonths),
              })} · `
            : ''}
          {t('detailRequirementWeight', {
            weight: format.number(Number(skill.requirement.weight), { maximumFractionDigits: 2 }),
            importance: format.number(Number(skill.requirement.importance)),
          })}
        </p>
      </div>
    </EvidenceItem>
  );
}

/** Requirement-by-requirement evidence with a status bar and a status filter. */
export function MatchEvidenceSection({
  skills,
  skillSummary,
}: {
  skills: readonly MatchSkill[];
  skillSummary: string;
}) {
  const t = useTranslations('matching');
  const [evidenceFilter, setEvidenceFilter] = useState('');
  const counts = {
    MATCHED: skills.filter((skill) => skill.status === 'MATCHED').length,
    PARTIAL: skills.filter((skill) => skill.status === 'PARTIAL').length,
    UNKNOWN: skills.filter((skill) => skill.status === 'UNKNOWN').length,
    MISSING: skills.filter((skill) => skill.status === 'MISSING').length,
  };
  const visibleSkills = evidenceFilter
    ? skills.filter((skill) => skill.status === evidenceFilter)
    : skills;

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('requirementEvidence')}</CardTitle>
        <CardDescription>{t('requirementEvidenceDescription')}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {skills.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noSkills')}</p>
        ) : (
          <>
            <div
              className="flex h-2 w-full overflow-hidden rounded-full bg-muted"
              role="img"
              aria-label={skillSummary}
            >
              {(Object.keys(counts) as Array<keyof typeof counts>).map((status) =>
                counts[status] > 0 ? (
                  <div
                    key={status}
                    className={statusTone[status]}
                    style={{ width: `${(counts[status] / skills.length) * 100}%` }}
                  />
                ) : null,
              )}
            </div>
            <CategoryFilter
              size="sm"
              ariaLabel={t('requirementEvidence')}
              value={evidenceFilter}
              onChange={setEvidenceFilter}
              options={[
                { value: '', label: t('evidenceFilterAll'), count: skills.length },
                ...(['MATCHED', 'PARTIAL', 'UNKNOWN', 'MISSING'] as const)
                  .filter((status) => counts[status] > 0)
                  .map((status) => ({
                    value: status,
                    label: t(skillStatusKeys[status]),
                    count: counts[status],
                  })),
              ]}
            />
            <EvidenceList>
              {visibleSkills.map((skill) => (
                <SkillEvidenceItem
                  key={`${skill.requirement.skillId}-${skill.requirement.name}`}
                  skill={skill}
                />
              ))}
            </EvidenceList>
          </>
        )}
      </CardContent>
    </Card>
  );
}
