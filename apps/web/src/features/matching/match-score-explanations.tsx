'use client';

import { useLocale, useTranslations } from 'next-intl';
import type { ApplicationMatchRunResponse } from '@hiresense/types';
import { ChevronDown, Info } from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@hiresense/ui/components/alert';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@hiresense/ui/components/collapsible';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import type { BusinessMatchGroup, BusinessMatchPart } from './score-presentation';

export const componentLabelKeys: Record<
  BusinessMatchGroup['code'],
  'componentSkill' | 'componentExperience' | 'componentEducation'
> = {
  SKILL: 'componentSkill',
  EXPERIENCE: 'componentExperience',
  EDUCATION: 'componentEducation',
};
export type MatchSkill = ApplicationMatchRunResponse['skills'][number];
export type Formatters = ReturnType<typeof useAppFormatters>;

/** Share in 0..1 shown as a whole percent. */
export function toPercent(format: Formatters, fraction: number): string {
  return format.number(Math.round(Math.max(0, fraction) * 100));
}

/** A group that the job places no requirement on and that is not counted in the overall score. */
export function isLeftOut(group: BusinessMatchGroup): boolean {
  return group.notRequired && !group.legacyDefaultScoreCounted;
}

export function ComponentExplanation({
  group,
  skillSummary,
}: {
  group: BusinessMatchGroup;
  skillSummary: string;
}) {
  const t = useTranslations('matching');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const explanation = group.explanation;
  if (group.notRequired)
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {group.legacyDefaultScoreCounted
          ? t('detailLegacyScoreNote')
          : group.code === 'SKILL'
            ? t('detailNoSkillRequirementDescription')
            : t('detailNotRequiredDescription')}
      </p>
    );
  if (group.excludedFromTotal)
    return <p className="mt-3 text-xs text-muted-foreground">{t('zeroWeight')}</p>;
  if (group.score === null)
    return <p className="mt-3 text-xs text-muted-foreground">{t('notEnoughStructuredEvidence')}</p>;
  if (group.code === 'SKILL')
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {skillSummary}
        {group.hasUnassessed ? ` ${t('notEnoughStructuredEvidence')}` : ''}
      </p>
    );
  if (group.code === 'EXPERIENCE' && explanation?.experience)
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {explanation.experience.knownExperienceMonths == null
          ? t('experienceNotQuantified')
          : t('experienceSummary', {
              months: format.number(explanation.experience.knownExperienceMonths),
            }) +
            (explanation.experience.requiredMinMonths == null
              ? ''
              : t('experienceRequired', {
                  months: format.number(explanation.experience.requiredMinMonths),
                }))}
      </p>
    );
  if (group.code === 'EDUCATION' && explanation?.education)
    return (
      <p className="mt-3 text-xs text-muted-foreground">
        {explanation.education.highestDegree
          ? labels.educationDegree(explanation.education.highestDegree)
          : t('degreeNotNormalized')}
        {explanation.education.requiredMinDegree
          ? t('degreeRequired', {
              degree: labels.educationDegree(explanation.education.requiredMinDegree),
            })
          : ''}
      </p>
    );
  return null;
}

type WeightTranslator = (
  key: 'detailPartWeightShift' | 'detailPartWeightPlain',
  values: Record<string, string>,
) => string;

function weightText(t: WeightTranslator, format: Formatters, part: BusinessMatchPart) {
  const effective = toPercent(format, part.effectiveWeight);
  if (
    part.configuredWeight != null &&
    Math.abs(part.configuredWeight - part.effectiveWeight) > 0.0005
  )
    return t('detailPartWeightShift', {
      configured: toPercent(format, part.configuredWeight),
      effective,
    });
  return t('detailPartWeightPlain', { effective });
}

function SkillCalculation({
  group,
  skills,
}: {
  group: BusinessMatchGroup;
  skills: readonly MatchSkill[];
}) {
  const t = useTranslations('matching');
  const format = useAppFormatters();
  const required = skills.filter((skill) => skill.requirement.isRequired);
  const preferred = skills.filter((skill) => !skill.requirement.isRequired);
  const count = (list: readonly MatchSkill[], status: MatchSkill['status']) =>
    list.filter((skill) => skill.status === status).length;
  const semanticPart = group.parts.find((part) => part.code === 'SKILL_SEMANTIC');
  const semantic = semanticPart?.explanation.semantic ?? null;
  return (
    <>
      {required.length > 0 ? (
        <li>
          {t('detailSkillRequired', {
            matched: format.number(count(required, 'MATCHED')),
            total: format.number(required.length),
            partial: format.number(count(required, 'PARTIAL')),
            unknown: format.number(count(required, 'UNKNOWN')),
          })}
        </li>
      ) : null}
      {preferred.length > 0 ? (
        <li>
          {t('detailSkillPreferred', {
            matched: format.number(count(preferred, 'MATCHED')),
            total: format.number(preferred.length),
          })}
        </li>
      ) : null}
      {group.parts.map((part) => {
        const name =
          part.code === 'SKILL_EXACT'
            ? t('detailPartExact')
            : part.code === 'SKILL_SEMANTIC'
              ? t('detailPartSemantic')
              : t('detailPartSkill');
        if (part.score !== null)
          return (
            <li key={part.code}>
              {t('detailPartScore', {
                name,
                score: format.number(part.score, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                }),
                weight: weightText(t, format, part),
              })}
            </li>
          );
        if (part.code === 'SKILL_SEMANTIC')
          return (
            <li key={part.code}>
              {part.status === 'NOT_APPLICABLE'
                ? t('detailSemanticNotNeeded')
                : part.status === 'UNAVAILABLE'
                  ? t('detailSemanticUnavailable')
                  : t('detailPartNotAssessed', { name })}
            </li>
          );
        return <li key={part.code}>{t('detailPartNotAssessed', { name })}</li>;
      })}
      {semantic && semantic.evaluatedCount > 0 ? (
        <li>
          {t('detailSemanticCounts', {
            evaluated: format.number(semantic.evaluatedCount),
            matched: format.number(semantic.matchedCount),
            partial: format.number(semantic.partialCount),
            unknown: format.number(semantic.unknownCount),
          })}
          {semantic.matchedThreshold != null && semantic.partialThreshold != null
            ? ` ${t('detailSemanticThresholds', {
                matched: toPercent(format, semantic.matchedThreshold),
                partial: toPercent(format, semantic.partialThreshold),
              })}`
            : ''}
        </li>
      ) : null}
      <li>{t('detailExactHelp')}</li>
    </>
  );
}

function ExperienceCalculation({ group }: { group: BusinessMatchGroup }) {
  const t = useTranslations('matching');
  const format = useAppFormatters();
  const experience = group.explanation?.experience;
  if (!experience) return null;
  const known = experience.knownExperienceMonths;
  const requiredMin = experience.requiredMinMonths;
  const status = group.explanation?.status;
  return (
    <>
      <li>
        {known == null
          ? t('detailExperienceUnquantified')
          : t('detailExperienceKnown', { months: format.number(known) })}
        {known != null && experience.experienceMonthsSource === 'UNIQUE_INTERVALS'
          ? ` ${t('detailExperienceSourceUnique')}`
          : known != null && experience.experienceMonthsSource === 'ENTRY_SUM'
            ? ` ${t('detailExperienceSourceSum')}`
            : ''}
      </li>
      {requiredMin != null ? (
        <li>{t('detailExperienceRequired', { months: format.number(requiredMin) })}</li>
      ) : null}
      {experience.preferredMaxMonths != null ? (
        <li>
          {t('detailExperiencePreferred', { months: format.number(experience.preferredMaxMonths) })}
        </li>
      ) : null}
      {status === 'MET' ? <li>{t('detailExperienceMet')}</li> : null}
      {status === 'PARTIAL' && known != null && requiredMin != null ? (
        <li>
          {t('detailExperiencePartial', {
            known: format.number(known),
            required: format.number(requiredMin),
          })}
        </li>
      ) : null}
      {status === 'MISSING' ? <li>{t('detailExperienceMissing')}</li> : null}
      {status === 'UNKNOWN' ? <li>{t('detailExperienceUnknown')}</li> : null}
    </>
  );
}

function EducationCalculation({ group }: { group: BusinessMatchGroup }) {
  const t = useTranslations('matching');
  const labels = useDomainLabels();
  const education = group.explanation?.education;
  if (!education) return null;
  const status = group.explanation?.status;
  return (
    <>
      <li>
        {education.highestDegree
          ? t('detailEducationHighest', { degree: labels.educationDegree(education.highestDegree) })
          : t('detailEducationNone')}
      </li>
      {education.requiredMinDegree ? (
        <li>
          {t('detailEducationRequired', {
            degree: labels.educationDegree(education.requiredMinDegree),
          })}
        </li>
      ) : null}
      {status === 'MET' ? <li>{t('detailEducationMet')}</li> : null}
      {status === 'PARTIAL' ? <li>{t('detailEducationPartial')}</li> : null}
      {status === 'MISSING' ? <li>{t('detailEducationMissing')}</li> : null}
      {status === 'UNKNOWN' ? <li>{t('detailEducationUnknown')}</li> : null}
    </>
  );
}

export function ComponentCalculation({
  group,
  skills,
}: {
  group: BusinessMatchGroup;
  skills: readonly MatchSkill[];
}) {
  const t = useTranslations('matching');
  const format = useAppFormatters();
  const weightPercent = toPercent(format, group.weight);
  const showWeightShift =
    group.configuredWeight != null && Math.abs(group.configuredWeight - group.weight) > 0.0005;
  return (
    <Collapsible className="mt-3 border-t pt-3">
      <CollapsibleTrigger className="group flex w-full items-center justify-between gap-2 rounded-md text-left text-xs font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
        {t('detailToggle')}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 transition-transform group-data-[panel-open]:rotate-180"
        />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <ul className="mt-2 flex list-disc flex-col gap-1.5 pl-4 text-xs text-muted-foreground">
          {group.code === 'SKILL' ? <SkillCalculation group={group} skills={skills} /> : null}
          {group.code === 'EXPERIENCE' ? <ExperienceCalculation group={group} /> : null}
          {group.code === 'EDUCATION' ? <EducationCalculation group={group} /> : null}
          {group.score !== null && group.weightedScore !== null ? (
            <li>
              {t('detailScoreLine', {
                score: format.number(group.score, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                }),
                weight: weightPercent,
                contribution: format.number(group.weightedScore, {
                  minimumFractionDigits: 1,
                  maximumFractionDigits: 1,
                }),
              })}
            </li>
          ) : null}
          <li>
            {group.configuredWeight == null
              ? t('detailWeightOnly', { weight: weightPercent })
              : showWeightShift
                ? t('detailWeightRenormalized', {
                    configured: toPercent(format, group.configuredWeight),
                    weight: weightPercent,
                  })
                : t('detailWeightSame', { weight: weightPercent })}
          </li>
        </ul>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** Explains, by name, which criteria were left out of the overall score and why. */
export function ScoreNotice({
  groups,
  warnings,
}: {
  groups: readonly BusinessMatchGroup[];
  warnings: ApplicationMatchRunResponse['explainability']['warnings'];
}) {
  const t = useTranslations('matching');
  const locale = useLocale();
  const listFormat = new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' });
  const names = (list: readonly BusinessMatchGroup[]) =>
    listFormat.format(list.map((group) => t(componentLabelKeys[group.code])));

  const notRequired = groups.filter(isLeftOut);
  const legacy = groups.filter((group) => group.legacyDefaultScoreCounted);
  const unassessed = groups.filter(
    (group) =>
      !group.notRequired && group.parts.length > 0 && group.score === null && group.hasUnassessed,
  );
  const leftOutCodes = new Set<string>([...notRequired, ...unassessed].map((group) => group.code));
  const sentences: string[] = [];
  if (notRequired.length > 0)
    sentences.push(t('detailNoticeNotRequired', { components: names(notRequired) }));
  if (unassessed.length > 0)
    sentences.push(t('detailNoticeUnassessed', { components: names(unassessed) }));
  for (const warning of warnings) {
    if (warning.componentCode === 'SKILL_SEMANTIC') {
      if (leftOutCodes.has('SKILL')) continue;
      sentences.push(
        warning.code === 'COMPONENT_UNAVAILABLE'
          ? t('detailNoticeSemanticUnavailable')
          : t('detailNoticeSemanticUnknown'),
      );
      continue;
    }
    const group = groups.find(
      (item) =>
        item.parts.some((part) => part.code === warning.componentCode) &&
        !leftOutCodes.has(item.code),
    );
    if (!group) continue;
    leftOutCodes.add(group.code);
    sentences.push(
      warning.code === 'COMPONENT_UNAVAILABLE'
        ? t('detailNoticeUnavailable', { components: names([group]) })
        : t('detailNoticeUnassessed', { components: names([group]) }),
    );
  }
  if (sentences.length > 0) sentences.push(t('detailNoticeRenormalized'));
  if (legacy.length > 0) sentences.push(t('detailNoticeLegacy', { components: names(legacy) }));
  if (sentences.length === 0) return null;
  return (
    <Alert>
      <Info />
      <AlertTitle>{t('detailNoticeTitle')}</AlertTitle>
      <AlertDescription>
        <ul className="flex list-disc flex-col gap-1 pl-4">
          {sentences.map((sentence) => (
            <li key={sentence}>{sentence}</li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
