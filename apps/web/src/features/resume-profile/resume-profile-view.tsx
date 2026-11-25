'use client';

import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { Alert, AlertDescription } from '@hiresense/ui/components/alert';
import { Item } from '@hiresense/ui/components/item';
import { Badge } from '@/components/reui/badge';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import type { RenderableResumeProfile, ResumeProfileNotice } from './types';

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

function Labeled({ label, value }: { label: string; value: string | null | undefined }) {
  if (!value) return null;
  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="break-words text-sm">{value}</dd>
    </div>
  );
}

function Chips({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex flex-wrap gap-1">
      {items.map((item) => (
        <li key={item}>
          <Badge variant="outline">{item}</Badge>
        </li>
      ))}
    </ul>
  );
}

function Bullets({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
      {items.map((item, index) => (
        <li key={`${index}-${item}`}>{item}</li>
      ))}
    </ul>
  );
}

/** Which part of the profile to render; unmatched content belongs to `basics`. Omit for the full profile. */
export type ResumeProfileSection = 'basics' | 'experience' | 'education' | 'skills' | 'contact';

function dedupe(values: string[]): string[] {
  return [...new Set(values)];
}

export function ResumeProfileView({
  profile,
  notices = [],
  section,
}: {
  profile: RenderableResumeProfile;
  notices?: ResumeProfileNotice[];
  section?: ResumeProfileSection;
}) {
  const t = useTranslations('resumeProfile');
  const format = useAppFormatters();
  const { personal, summary } = profile;
  const sensitive = 'sensitive' in profile ? profile.sensitive : null;
  const sensitiveRows = sensitive
    ? [
        { key: 'dateOfBirth', label: t('dateOfBirth'), value: sensitive.dateOfBirth?.value },
        { key: 'gender', label: t('gender'), value: sensitive.gender?.value },
        { key: 'maritalStatus', label: t('maritalStatus'), value: sensitive.maritalStatus?.value },
        { key: 'nationality', label: t('nationality'), value: sensitive.nationality?.value },
      ].filter((row) => !!row.value)
    : [];
  const hasContact =
    personal.emails.length > 0 ||
    personal.phones.length > 0 ||
    !!personal.address ||
    personal.links.length > 0;
  const skillNames = new Set(profile.skills.listed.map((skill) => skill.name.toLowerCase()));
  const recognizedOnly = profile.skills.recognized.filter(
    (name) => !skillNames.has(name.toLowerCase()),
  );
  const months = profile.derived.totalExperienceMonthsUnique;
  const additional = profile.additional.filter((group) => group.items.length > 0);
  const shows = (target: ResumeProfileSection) => section === undefined || section === target;

  return (
    <div className="flex flex-col gap-6">
      {notices.includes('PARTIAL_EXTRACTION') ? (
        <Alert role="note">
          <AlertDescription>{t('noticePartialExtraction')}</AlertDescription>
        </Alert>
      ) : null}

      {shows('basics') && (personal.fullName || personal.headline) ? (
        <header className="flex flex-col gap-1">
          {personal.fullName ? (
            <p className="text-lg font-semibold">{personal.fullName.value}</p>
          ) : null}
          {personal.headline ? (
            <p className="text-sm text-muted-foreground">{personal.headline.value}</p>
          ) : null}
        </header>
      ) : null}

      {shows('basics') && (months > 0 || profile.derived.highestDegreeLevel) ? (
        <dl className="grid gap-3 sm:grid-cols-3">
          {months > 0 ? (
            <Labeled
              label={t('totalExperience')}
              value={t('monthsCount', { count: format.number(months) })}
            />
          ) : null}
          {profile.derived.highestDegreeLevel ? (
            <Labeled
              label={t('highestDegree')}
              value={t(`degreeLevel.${profile.derived.highestDegreeLevel}`)}
            />
          ) : null}
        </dl>
      ) : null}

      {shows('contact') && hasContact ? (
        <Section title={t('contactTitle')}>
          <dl className="grid gap-3 sm:grid-cols-2">
            {personal.emails.length > 0 ? (
              <Labeled
                label={t('emails')}
                value={dedupe(personal.emails.map((email) => email.value)).join(', ')}
              />
            ) : null}
            {personal.phones.length > 0 ? (
              <Labeled
                label={t('phones')}
                value={dedupe(personal.phones.map((phone) => phone.value)).join(', ')}
              />
            ) : null}
            <Labeled label={t('address')} value={personal.address?.value} />
          </dl>
          {personal.links.length > 0 ? (
            <ul className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
              {personal.links.map((link) => (
                <li key={link.url} className="min-w-0">
                  <span className="text-xs text-muted-foreground">
                    {t(`linkKind.${link.kind}`)}:{' '}
                  </span>
                  <span className="break-all">{link.url}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </Section>
      ) : null}

      {shows('basics') && sensitiveRows.length > 0 ? (
        <Section title={t('sensitiveTitle')}>
          <dl className="grid gap-3 sm:grid-cols-2">
            {sensitiveRows.map((row) => (
              <Labeled key={row.key} label={row.label} value={row.value} />
            ))}
          </dl>
        </Section>
      ) : null}

      {shows('basics') && summary ? (
        <Section title={summary.title ?? t('summaryTitle')}>
          <p className="whitespace-pre-line text-sm text-muted-foreground">{summary.text}</p>
        </Section>
      ) : null}

      {shows('experience') && profile.experiences.length > 0 ? (
        <Section title={t('experienceTitle')}>
          <ol className="flex flex-col gap-3">
            {profile.experiences.map((experience) => (
              <Item variant="outline" key={experience.ordinal} render={<li />} className="block">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">{experience.jobTitle ?? t('roleUnknown')}</p>
                    <p className="text-sm text-muted-foreground">
                      {experience.companyName ?? t('companyUnknown')}
                      {' · '}
                      {experience.rawDateRange}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {experience.employmentType ? (
                      <Badge variant="outline">
                        {t(`employmentType.${experience.employmentType}`)}
                      </Badge>
                    ) : null}
                    {experience.isCurrent ? (
                      <Badge variant="success-light">{t('current')}</Badge>
                    ) : null}
                  </div>
                </div>
                {experience.description ? (
                  <p className="mt-2 text-sm text-muted-foreground">{experience.description}</p>
                ) : null}
                <div className="mt-2 flex flex-col gap-2">
                  <Bullets items={experience.responsibilities} />
                  <Chips items={experience.technologies} />
                </div>
              </Item>
            ))}
          </ol>
        </Section>
      ) : null}

      {shows('education') && profile.educations.length > 0 ? (
        <Section title={t('educationTitle')}>
          <ol className="flex flex-col gap-3">
            {profile.educations.map((education) => (
              <Item variant="outline" key={education.ordinal} render={<li />} className="block">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="font-medium">
                      {education.institutionName ?? t('institutionUnknown')}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {[education.degree, education.fieldOfStudy].filter(Boolean).join(' · ')}
                    </p>
                    {education.rawDateRange ? (
                      <p className="text-sm text-muted-foreground">{education.rawDateRange}</p>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {education.degreeLevel ? (
                      <Badge variant="outline">{t(`degreeLevel.${education.degreeLevel}`)}</Badge>
                    ) : null}
                    {education.gpa ? (
                      <Badge variant="outline">{t('gpa', { value: education.gpa.raw })}</Badge>
                    ) : null}
                  </div>
                </div>
              </Item>
            ))}
          </ol>
        </Section>
      ) : null}

      {shows('skills') && (profile.skills.listed.length > 0 || recognizedOnly.length > 0) ? (
        <Section title={t('skillsTitle')}>
          <Chips items={dedupe(profile.skills.listed.map((skill) => skill.name))} />
          {recognizedOnly.length > 0 ? (
            <div className="flex flex-col gap-1">
              <p className="text-xs text-muted-foreground">{t('skillsRecognized')}</p>
              <Chips items={recognizedOnly} />
            </div>
          ) : null}
        </Section>
      ) : null}

      {shows('basics') && profile.projects.length > 0 ? (
        <Section title={t('projectsTitle')}>
          <ol className="flex flex-col gap-3">
            {profile.projects.map((project) => (
              <Item variant="outline" key={project.ordinal} render={<li />} className="block">
                <p className="font-medium">{project.name ?? t('projectUnknown')}</p>
                {project.role ? (
                  <p className="text-sm text-muted-foreground">{project.role}</p>
                ) : null}
                {project.description ? (
                  <p className="mt-2 text-sm text-muted-foreground">{project.description}</p>
                ) : null}
                <div className="mt-2 flex flex-col gap-2">
                  <Bullets items={project.highlights} />
                  <Chips items={project.technologies} />
                  {project.urls.length > 0 ? (
                    <ul className="flex flex-col gap-0.5 text-sm">
                      {project.urls.map((url) => (
                        <li key={url} className="break-all">
                          {url}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </div>
              </Item>
            ))}
          </ol>
        </Section>
      ) : null}

      {shows('basics') && profile.certifications.length > 0 ? (
        <Section title={t('certificationsTitle')}>
          <ul className="flex flex-col gap-2">
            {profile.certifications.map((certification) => (
              <li key={certification.ordinal} className="text-sm">
                <span className="font-medium">{certification.name}</span>
                <span className="text-muted-foreground">
                  {[certification.issuer, certification.issueDateRaw, certification.score]
                    .filter(Boolean)
                    .map((part) => ` · ${part}`)
                    .join('')}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {shows('basics') && profile.languages.length > 0 ? (
        <Section title={t('languagesTitle')}>
          <ul className="flex flex-col gap-2">
            {profile.languages.map((language) => (
              <li key={language.ordinal} className="text-sm">
                <span className="font-medium">{language.name}</span>
                <span className="text-muted-foreground">
                  {[
                    language.proficiencyRaw,
                    language.cefr ? t(`cefr.${language.cefr}`) : null,
                    language.testName
                      ? [language.testName, language.testScore].filter(Boolean).join(' ')
                      : null,
                  ]
                    .filter(Boolean)
                    .map((part) => ` · ${part}`)
                    .join('')}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}

      {(shows('basics') ? additional : []).map((group, index) => (
        <Section
          key={`${group.code}-${index}`}
          title={group.heading ?? t(`additionalCode.${group.code}`)}
        >
          <ul className="flex list-disc flex-col gap-1 pl-5 text-sm text-muted-foreground">
            {group.items.map((item, itemIndex) => (
              <li key={`${itemIndex}-${item.text}`}>
                {item.text}
                {item.rawDateRange ? ` (${item.rawDateRange})` : ''}
              </li>
            ))}
          </ul>
        </Section>
      ))}
    </div>
  );
}
