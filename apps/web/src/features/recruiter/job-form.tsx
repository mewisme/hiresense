'use client';

import { LocationCascader } from '@/components/location/location-cascader';
import { JobSkillPicker } from './job-skill-picker';
import { Fragment, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Plus, X } from 'lucide-react';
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
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Spinner } from '@hiresense/ui/components/spinner';
import { Textarea } from '@hiresense/ui/components/textarea';
import {
  Stepper,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperSeparator,
  StepperTitle,
} from '@/components/reui/stepper';
import { useAppFormatters } from '@/i18n/use-app-formatters';
import { useDomainLabels } from '@/i18n/use-domain-labels';
import type { JobFormValue, JobVersionDetail, SkillOption } from './types';

const educationOptionCodes = [
  'NOT_REQUIRED',
  'HIGH_SCHOOL',
  'ASSOCIATE',
  'BACHELOR',
  'MASTER',
  'DOCTORATE',
] as const;
const employmentOptionCodes = [
  'NOT_SET',
  'FULL_TIME',
  'PART_TIME',
  'CONTRACT',
  'INTERNSHIP',
  'TEMPORARY',
  'FREELANCE',
  'OTHER',
] as const;
const workplaceOptionCodes = ['NOT_SET', 'ONSITE', 'HYBRID', 'REMOTE'] as const;

export function createEmptyJobForm(): JobFormValue {
  return {
    title: '',
    summary: '',
    description: '',
    responsibilities: '',
    requirements: '',
    benefits: '',
    softSkills: '',
    employmentType: '',
    workplaceType: '',
    experienceMinMonths: '',
    experienceMaxMonths: '',
    educationMinDegree: '',
    salaryMin: '',
    salaryMax: '',
    salaryCurrency: '',
    applicationDeadline: '',
    locations: [],
    skills: [],
  };
}

export function jobFormFromVersion(version: JobVersionDetail): JobFormValue {
  return {
    title: version.title,
    summary: version.summary ?? '',
    description: version.description,
    responsibilities: version.responsibilities ?? '',
    requirements: version.requirements ?? '',
    benefits: version.benefits ?? '',
    softSkills: (version.softSkills ?? []).join('\n'),
    employmentType: version.employmentType ?? '',
    workplaceType: version.workplaceType ?? '',
    experienceMinMonths: version.experienceMinMonths?.toString() ?? '',
    experienceMaxMonths: version.experienceMaxMonths?.toString() ?? '',
    educationMinDegree: version.educationMinDegree ?? '',
    salaryMin: version.salaryMin ?? '',
    salaryMax: version.salaryMax ?? '',
    salaryCurrency: version.salaryCurrency ?? '',
    applicationDeadline: toLocalDateTime(version.applicationDeadline),
    locations: version.locations.map((item) => ({
      locationId: item.locationId ?? '',
      addressText: item.addressText ?? '',
      displayName: item.displayName,
      city: item.city ?? '',
      region: item.region ?? '',
      countryCode: item.countryCode ?? '',
    })),
    skills: version.skills.map((item) => ({
      skillId: item.skillId,
      isRequired: item.isRequired,
      minExperienceMonths: item.minExperienceMonths?.toString() ?? '',
    })),
  };
}

export function toJobPayload(value: JobFormValue) {
  return {
    title: value.title.trim(),
    summary: nullableText(value.summary),
    description: value.description.trim(),
    responsibilities: nullableText(value.responsibilities),
    requirements: nullableText(value.requirements),
    benefits: nullableText(value.benefits),
    softSkills: value.softSkills
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
    employmentType: value.employmentType || null,
    workplaceType: value.workplaceType || null,
    experienceMinMonths: nullableNumber(value.experienceMinMonths),
    experienceMaxMonths: nullableNumber(value.experienceMaxMonths),
    educationMinDegree: value.educationMinDegree || null,
    salaryMin: nullableText(value.salaryMin),
    salaryMax: nullableText(value.salaryMax),
    salaryCurrency: value.salaryCurrency.trim().toUpperCase() || null,
    applicationDeadline: value.applicationDeadline
      ? new Date(value.applicationDeadline).toISOString()
      : null,
    locations: value.locations.flatMap((item): Array<Record<string, string | null>> => {
      if (item.locationId)
        return [{ locationId: item.locationId, addressText: nullableText(item.addressText) }];
      if (!item.displayName.trim()) return [];
      return [
        {
          displayName: item.displayName.trim(),
          addressText: nullableText(item.addressText),
          city: nullableText(item.city),
          region: nullableText(item.region),
          countryCode: item.countryCode.trim().toUpperCase() || null,
        },
      ];
    }),
    skills: value.skills.map((item) => ({
      skillId: item.skillId,
      isRequired: item.isRequired,
      minExperienceMonths: nullableNumber(item.minExperienceMonths ?? ''),
      importance: 3,
      weight: '1',
    })),
  };
}

export type JobFormStep = 1 | 2 | 3;
export type JobFormErrorKey =
  | 'validationTitleRequired'
  | 'validationDescriptionRequired'
  | 'validationExperienceRange'
  | 'validationSalaryRange'
  | 'validationCurrency';
export interface JobFormError {
  step: JobFormStep;
  key: JobFormErrorKey;
}

/** Validates the whole form; each error is tagged with the step whose fields it belongs to. */
export function validateJobForm(value: JobFormValue): JobFormError[] {
  const errors: JobFormError[] = [];
  if (!value.title.trim()) errors.push({ step: 1, key: 'validationTitleRequired' });
  if (!value.description.trim()) errors.push({ step: 1, key: 'validationDescriptionRequired' });
  const expMin = nullableNumber(value.experienceMinMonths);
  const expMax = nullableNumber(value.experienceMaxMonths);
  if (expMin != null && expMax != null && expMin > expMax)
    errors.push({ step: 2, key: 'validationExperienceRange' });
  const salaryMin = nullableNumber(value.salaryMin);
  const salaryMax = nullableNumber(value.salaryMax);
  if (salaryMin != null && salaryMax != null && salaryMin > salaryMax)
    errors.push({ step: 3, key: 'validationSalaryRange' });
  const currency = value.salaryCurrency.trim();
  if (currency && !/^[A-Za-z]{3}$/.test(currency))
    errors.push({ step: 3, key: 'validationCurrency' });
  return errors;
}

const STEP_COUNT = 4;
const stepTitleKeys = ['stepGeneral', 'stepRequirements', 'stepBenefits', 'stepReview'] as const;

export function JobForm({
  value,
  onChange,
  skills,
  saving,
  submitLabel,
  onSubmit,
  stepped = false,
}: {
  value: JobFormValue;
  onChange: (value: JobFormValue) => void;
  skills: SkillOption[];
  saving: boolean;
  submitLabel: string;
  onSubmit: () => void;
  /** Splits the form into a four-step flow with per-step validation; otherwise one page. */
  stepped?: boolean;
}) {
  const t = useTranslations('recruiter');
  const [step, setStep] = useState(1);
  const [stepErrors, setStepErrors] = useState<JobFormError[]>([]);

  function goNext() {
    const errors = validateJobForm(value).filter((error) => error.step === step);
    setStepErrors(errors);
    if (errors.length === 0) setStep((current) => Math.min(current + 1, STEP_COUNT));
  }

  function goBack() {
    setStepErrors([]);
    setStep((current) => Math.max(current - 1, 1));
  }

  function submit() {
    if (!stepped) {
      const errors = validateJobForm(value);
      setStepErrors(errors);
      if (errors.length === 0) onSubmit();
      return;
    }
    if (step < STEP_COUNT) {
      goNext();
      return;
    }
    const errors = validateJobForm(value);
    if (errors.length > 0) {
      setStepErrors([errors[0]]);
      setStep(errors[0].step);
      return;
    }
    onSubmit();
  }

  const submitButton = (
    <Button type="submit" disabled={saving}>
      {saving ? (
        <>
          <Spinner />
          {t('saving')}
        </>
      ) : (
        submitLabel
      )}
    </Button>
  );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="flex flex-col gap-6"
    >
      {stepped ? (
        <Stepper value={step}>
          <StepperNav aria-label={t('jobFormSteps')}>
            {stepTitleKeys.map((key, index) => (
              <StepperItem key={key} step={index + 1}>
                <div className="flex items-center gap-2">
                  <StepperIndicator>
                    <span className="group-data-[state=completed]/step:hidden tabular-nums">
                      {index + 1}
                    </span>
                    <Check className="hidden size-3.5 group-data-[state=completed]/step:block" />
                  </StepperIndicator>
                  <StepperTitle className="hidden text-muted-foreground group-data-[state=active]/step:text-foreground group-data-[state=completed]/step:text-foreground sm:block">
                    {t(key)}
                  </StepperTitle>
                </div>
                {index < STEP_COUNT - 1 ? <StepperSeparator /> : null}
              </StepperItem>
            ))}
          </StepperNav>
        </Stepper>
      ) : null}

      {stepErrors.length > 0 ? (
        <Alert variant="destructive">
          <AlertTitle>{t('validationAlertTitle')}</AlertTitle>
          <AlertDescription>
            <ul className="flex flex-col gap-1">
              {stepErrors.map((error) => (
                <li key={error.key}>{t(error.key)}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      ) : null}

      {!stepped || step === 1 ? <GeneralSection value={value} onChange={onChange} /> : null}
      {!stepped || step === 2 ? (
        <RequirementsSection value={value} onChange={onChange} skills={skills} saving={saving} />
      ) : null}
      {!stepped || step === 3 ? <BenefitsSection value={value} onChange={onChange} /> : null}
      {stepped && step === STEP_COUNT ? <ReviewSection value={value} skills={skills} /> : null}

      {stepped ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Button type="button" variant="outline" disabled={step === 1 || saving} onClick={goBack}>
            <ArrowLeft />
            {t('stepBack')}
          </Button>
          {step < STEP_COUNT ? (
            <Button type="button" onClick={goNext}>
              {t('next')}
              <ArrowRight />
            </Button>
          ) : (
            submitButton
          )}
        </div>
      ) : (
        <div className="flex justify-end">{submitButton}</div>
      )}
    </form>
  );
}

type SectionProps = { value: JobFormValue; onChange: (value: JobFormValue) => void };

function GeneralSection({ value, onChange }: SectionProps) {
  const t = useTranslations('recruiter');
  const labels = useDomainLabels();
  function set<K extends keyof JobFormValue>(key: K, next: JobFormValue[K]) {
    onChange({ ...value, [key]: next });
  }
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t('jobContent')}</CardTitle>
          <CardDescription>{t('jobContentDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="title">{t('title')}</FieldLabel>
              <Input
                id="title"
                value={value.title}
                onChange={(event) => set('title', event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="summary">{t('summary')}</FieldLabel>
              <Textarea
                id="summary"
                rows={3}
                value={value.summary}
                onChange={(event) => set('summary', event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="description">{t('description')}</FieldLabel>
              <Textarea
                id="description"
                rows={7}
                value={value.description}
                onChange={(event) => set('description', event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="responsibilities">{t('responsibilities')}</FieldLabel>
              <Textarea
                id="responsibilities"
                rows={6}
                value={value.responsibilities}
                onChange={(event) => set('responsibilities', event.target.value)}
              />
            </Field>
            <div className="grid gap-4 md:grid-cols-2">
              <SelectField
                label={t('employmentType')}
                value={value.employmentType}
                options={employmentOptionCodes.map(
                  (code) =>
                    [code, code === 'NOT_SET' ? t('notSet') : labels.employmentType(code)] as const,
                )}
                onChange={(next) => set('employmentType', next)}
              />
              <SelectField
                label={t('workplaceType')}
                value={value.workplaceType}
                options={workplaceOptionCodes.map(
                  (code) =>
                    [code, code === 'NOT_SET' ? t('notSet') : labels.workplaceType(code)] as const,
                )}
                onChange={(next) => set('workplaceType', next)}
              />
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>{t('locations')}</CardTitle>
            <CardDescription>{t('locationsDescription')}</CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              set('locations', [
                ...value.locations,
                {
                  locationId: '',
                  addressText: '',
                  displayName: '',
                  city: '',
                  region: '',
                  countryCode: '',
                },
              ])
            }
          >
            <Plus />
            {t('addLocation')}
          </Button>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {value.locations.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t('noLocation')}</p>
          ) : (
            value.locations.map((location, index) => (
              <div key={index} className="grid gap-3 md:grid-cols-[1fr_1fr_auto]">
                <div className="flex flex-col gap-1">
                  <LocationCascader
                    value={location.locationId}
                    ariaLabel={t('locationPickerNumber', { index: index + 1 })}
                    onChange={(selection) =>
                      onChange({
                        ...value,
                        locations: value.locations.map((item, itemIndex) =>
                          itemIndex === index ? { ...item, locationId: selection.id } : item,
                        ),
                      })
                    }
                  />
                  {!location.locationId && location.displayName ? (
                    <p className="text-xs text-muted-foreground">
                      {t('locationLegacyNote', { name: location.displayName })}
                    </p>
                  ) : null}
                </div>
                <Input
                  aria-label={t('locationAddressNumber', { index: index + 1 })}
                  placeholder={t('locationAddressPlaceholder')}
                  value={location.addressText}
                  onChange={(event) =>
                    updateLocation(value, onChange, index, 'addressText', event.target.value)
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={t('removeLocationNumber', { index: index + 1 })}
                  onClick={() =>
                    set(
                      'locations',
                      value.locations.filter((_, itemIndex) => itemIndex !== index),
                    )
                  }
                >
                  <X />
                </Button>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </>
  );
}

function RequirementsSection({
  value,
  onChange,
  skills,
  saving,
}: SectionProps & { skills: SkillOption[]; saving: boolean }) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  function set<K extends keyof JobFormValue>(key: K, next: JobFormValue[K]) {
    onChange({ ...value, [key]: next });
  }
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t('stepRequirements')}</CardTitle>
          <CardDescription>{t('requirementsSectionDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="requirements">{t('requirements')}</FieldLabel>
              <Textarea
                id="requirements"
                rows={6}
                value={value.requirements}
                onChange={(event) => set('requirements', event.target.value)}
              />
              <FieldDescription>{t('requirementsHint')}</FieldDescription>
            </Field>
            <div className="grid gap-4 md:grid-cols-3">
              <NumberField
                label={t('minimumExperienceMonths')}
                value={value.experienceMinMonths}
                onChange={(next) => set('experienceMinMonths', next)}
              />
              <NumberField
                label={t('maximumExperienceMonths')}
                value={value.experienceMaxMonths}
                onChange={(next) => set('experienceMaxMonths', next)}
              />
              <Field>
                <FieldLabel>{t('minimumEducation')}</FieldLabel>
                <Select
                  value={value.educationMinDegree || 'NOT_REQUIRED'}
                  onValueChange={(next) =>
                    next != null && set('educationMinDegree', next === 'NOT_REQUIRED' ? '' : next)
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {(selected) =>
                        selected === 'NOT_REQUIRED'
                          ? t('notRequired')
                          : labels.educationDegree(selected)
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {educationOptionCodes.map((code) => (
                      <SelectItem key={code} value={code}>
                        {code === 'NOT_REQUIRED' ? t('notRequired') : labels.educationDegree(code)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <CardTitle>{t('canonicalSkills')}</CardTitle>
              <CardDescription>{t('canonicalSkillsDescription')}</CardDescription>
            </div>
            <Badge variant="outline" className="tabular-nums">
              {t('skillsSelected', { count: format.number(value.skills.length) })}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <JobSkillPicker
            skills={skills.filter((skill) => skill.category?.code !== 'SOFT_SKILL')}
            value={value.skills}
            onChange={(next) => set('skills', next)}
            disabled={saving}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <CardTitle>{t('softSkills')}</CardTitle>
              <CardDescription>{t('softSkillsDescription')}</CardDescription>
            </div>
            <Badge variant="outline" className="tabular-nums">
              {t('skillsSelected', { count: format.number(countLines(value.softSkills)) })}
            </Badge>
          </div>
        </CardHeader>
        <CardContent>
          <Field>
            <FieldLabel htmlFor="softSkills">{t('softSkills')}</FieldLabel>
            <Textarea
              id="softSkills"
              rows={4}
              value={value.softSkills}
              onChange={(event) => set('softSkills', event.target.value)}
              disabled={saving}
            />
            <FieldDescription>{t('softSkillsHint')}</FieldDescription>
          </Field>
        </CardContent>
      </Card>
    </>
  );
}

function BenefitsSection({ value, onChange }: SectionProps) {
  const t = useTranslations('recruiter');
  function set<K extends keyof JobFormValue>(key: K, next: JobFormValue[K]) {
    onChange({ ...value, [key]: next });
  }
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>{t('benefits')}</CardTitle>
          <CardDescription>{t('benefitsSectionDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <Field>
            <FieldLabel htmlFor="benefits">{t('benefits')}</FieldLabel>
            <Textarea
              id="benefits"
              rows={4}
              value={value.benefits}
              onChange={(event) => set('benefits', event.target.value)}
            />
          </Field>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t('employmentCompensation')}</CardTitle>
          <CardDescription>{t('employmentCompensationDescription')}</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid gap-4 md:grid-cols-4">
            <NumberField
              label={t('salaryMinimum')}
              value={value.salaryMin}
              onChange={(next) => set('salaryMin', next)}
            />
            <NumberField
              label={t('salaryMaximum')}
              value={value.salaryMax}
              onChange={(next) => set('salaryMax', next)}
            />
            <Field>
              <FieldLabel htmlFor="salaryCurrency">{t('currency')}</FieldLabel>
              <Input
                id="salaryCurrency"
                maxLength={3}
                placeholder={t('currencyPlaceholder')}
                value={value.salaryCurrency}
                onChange={(event) => set('salaryCurrency', event.target.value.toUpperCase())}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="applicationDeadline">{t('applicationDeadline')}</FieldLabel>
              <Input
                id="applicationDeadline"
                type="datetime-local"
                value={value.applicationDeadline}
                onChange={(event) => set('applicationDeadline', event.target.value)}
              />
            </Field>
          </div>
        </CardContent>
      </Card>
    </>
  );
}

function ReviewSection({ value, skills }: { value: JobFormValue; skills: SkillOption[] }) {
  const t = useTranslations('recruiter');
  const format = useAppFormatters();
  const labels = useDomainLabels();
  const skillNames = new Map(skills.map((skill) => [skill.id, skill.name]));
  const empty = t('notSet');
  const locationText = value.locations
    .map((item) => item.addressText.trim() || item.displayName.trim())
    .filter(Boolean)
    .join('; ');
  const salary =
    value.salaryMin || value.salaryMax
      ? [value.salaryMin || '…', value.salaryMax || '…'].join(' – ') +
        (value.salaryCurrency ? ` ${value.salaryCurrency}` : '')
      : '';
  const experience =
    value.experienceMinMonths || value.experienceMaxMonths
      ? t('monthsRange', {
          min: format.number(Number(value.experienceMinMonths || 0)),
          max: value.experienceMaxMonths ? format.number(Number(value.experienceMaxMonths)) : '…',
        })
      : '';
  const rows: Array<[string, string]> = [
    [t('title'), value.title.trim()],
    [t('summary'), value.summary.trim()],
    [t('description'), value.description.trim()],
    [t('responsibilities'), value.responsibilities.trim()],
    [t('employmentType'), value.employmentType ? labels.employmentType(value.employmentType) : ''],
    [t('workplaceType'), value.workplaceType ? labels.workplaceType(value.workplaceType) : ''],
    [t('locations'), locationText],
    [t('requirements'), value.requirements.trim()],
    [t('experience'), experience],
    [
      t('minimumEducation'),
      value.educationMinDegree
        ? labels.educationDegree(value.educationMinDegree)
        : t('notRequired'),
    ],
    [
      t('canonicalSkills'),
      value.skills.map((item) => skillNames.get(item.skillId) ?? item.skillId).join(', '),
    ],
    [
      t('softSkills'),
      value.softSkills
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .join(', '),
    ],
    [t('benefits'), value.benefits.trim()],
    [t('reviewSalary'), salary],
    [
      t('applicationDeadline'),
      value.applicationDeadline ? format.dateTime(new Date(value.applicationDeadline)) : '',
    ],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t('reviewTitle')}</CardTitle>
        <CardDescription>{t('reviewDescription')}</CardDescription>
      </CardHeader>
      <CardContent>
        <dl className="grid gap-x-6 gap-y-4 md:grid-cols-[minmax(0,12rem)_minmax(0,1fr)]">
          {rows.map(([label, text]) => (
            <Fragment key={label}>
              <dt className="text-sm text-muted-foreground">{label}</dt>
              <dd className="min-w-0 whitespace-pre-wrap break-words text-sm">{text || empty}</dd>
            </Fragment>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}

function countLines(text: string) {
  return text.split(/\r?\n/).filter((line) => line.trim()).length;
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly (readonly [string, string])[];
  onChange: (value: string) => void;
}) {
  const t = useTranslations('recruiter');
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Select
        value={value || 'NOT_SET'}
        onValueChange={(next) => next != null && onChange(next === 'NOT_SET' ? '' : next)}
      >
        <SelectTrigger className="w-full">
          <SelectValue>
            {(selected) => options.find(([item]) => item === selected)?.[1] ?? t('notSet')}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {options.map(([item, text]) => (
            <SelectItem key={item} value={item}>
              {text}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  );
}

function NumberField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Input
        type="number"
        min={0}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

function updateLocation(
  value: JobFormValue,
  onChange: (value: JobFormValue) => void,
  index: number,
  key: keyof JobFormValue['locations'][number],
  next: string,
) {
  onChange({
    ...value,
    locations: value.locations.map((item, itemIndex) =>
      itemIndex === index ? { ...item, [key]: next } : item,
    ),
  });
}

function nullableText(value: string) {
  return value.trim() || null;
}

function nullableNumber(value: string) {
  return value.trim() ? Number(value) : null;
}

function toLocalDateTime(value: string | null) {
  if (!value) return '';
  const date = new Date(value);
  const offset = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offset).toISOString().slice(0, 16);
}
