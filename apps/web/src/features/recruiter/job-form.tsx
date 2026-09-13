'use client';

import { Plus, X } from 'lucide-react';
import { Badge } from '@hiresense/ui/components/badge';
import { Button } from '@hiresense/ui/components/button';
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from '@hiresense/ui/components/card';
import { Checkbox } from '@hiresense/ui/components/checkbox';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@hiresense/ui/components/field';
import { Input } from '@hiresense/ui/components/input';
import { ScrollArea } from '@hiresense/ui/components/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@hiresense/ui/components/select';
import { Spinner } from '@hiresense/ui/components/spinner';
import { Textarea } from '@hiresense/ui/components/textarea';
import type { JobFormValue, JobVersionDetail, SkillOption } from './types';

const educationOptions = [
  { value: 'NOT_REQUIRED', label: 'Not required' },
  { value: 'HIGH_SCHOOL', label: 'High school' },
  { value: 'ASSOCIATE', label: 'Associate' },
  { value: 'BACHELOR', label: 'Bachelor' },
  { value: 'MASTER', label: 'Master' },
  { value: 'DOCTORATE', label: 'Doctorate' },
];
const employmentOptions = [
  ['NOT_SET', 'Not set'],
  ['FULL_TIME', 'Full time'],
  ['PART_TIME', 'Part time'],
  ['CONTRACT', 'Contract'],
  ['INTERNSHIP', 'Internship'],
  ['TEMPORARY', 'Temporary'],
  ['FREELANCE', 'Freelance'],
  ['OTHER', 'Other'],
] as const;
const workplaceOptions = [
  ['NOT_SET', 'Not set'],
  ['ONSITE', 'On-site'],
  ['HYBRID', 'Hybrid'],
  ['REMOTE', 'Remote'],
] as const;

export function createEmptyJobForm(): JobFormValue {
  return {
    title: '',
    summary: '',
    description: '',
    responsibilities: '',
    requirements: '',
    benefits: '',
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
      displayName: item.displayName,
      city: item.city ?? '',
      region: item.region ?? '',
      countryCode: item.countryCode ?? '',
    })),
    skills: version.skills.map((item) => ({ skillId: item.skillId, isRequired: item.isRequired })),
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
    locations: value.locations
      .filter((item) => item.displayName.trim())
      .map((item) => ({
        displayName: item.displayName.trim(),
        city: nullableText(item.city),
        region: nullableText(item.region),
        countryCode: item.countryCode.trim().toUpperCase() || null,
      })),
    skills: value.skills.map((item) => ({
      skillId: item.skillId,
      isRequired: item.isRequired,
      importance: 3,
      weight: '1',
    })),
  };
}

export function JobForm({
  value,
  onChange,
  skills,
  saving,
  submitLabel,
  onSubmit,
}: {
  value: JobFormValue;
  onChange: (value: JobFormValue) => void;
  skills: SkillOption[];
  saving: boolean;
  submitLabel: string;
  onSubmit: () => void;
}) {
  function set<K extends keyof JobFormValue>(key: K, next: JobFormValue[K]) {
    onChange({ ...value, [key]: next });
  }

  function toggleSkill(skillId: string) {
    const existing = value.skills.find((item) => item.skillId === skillId);
    set(
      'skills',
      existing
        ? value.skills.filter((item) => item.skillId !== skillId)
        : [...value.skills, { skillId, isRequired: true }],
    );
  }

  function toggleSkillPriority(skillId: string) {
    set(
      'skills',
      value.skills.map((item) =>
        item.skillId === skillId ? { ...item, isRequired: !item.isRequired } : item,
      ),
    );
  }

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      className="space-y-6"
    >
      <Card>
        <CardHeader>
          <CardTitle>Job content</CardTitle>
          <CardDescription>
            Keep candidate-facing content and requirement source text distinct.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <Field>
              <FieldLabel htmlFor="title">Title</FieldLabel>
              <Input
                id="title"
                required
                value={value.title}
                onChange={(event) => set('title', event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="summary">Summary</FieldLabel>
              <Textarea
                id="summary"
                rows={3}
                value={value.summary}
                onChange={(event) => set('summary', event.target.value)}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="description">Description</FieldLabel>
              <Textarea
                id="description"
                required
                rows={7}
                value={value.description}
                onChange={(event) => set('description', event.target.value)}
              />
            </Field>
            <div className="grid gap-4 lg:grid-cols-2">
              <Field>
                <FieldLabel htmlFor="responsibilities">Responsibilities</FieldLabel>
                <Textarea
                  id="responsibilities"
                  rows={6}
                  value={value.responsibilities}
                  onChange={(event) => set('responsibilities', event.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="requirements">Requirements</FieldLabel>
                <Textarea
                  id="requirements"
                  rows={6}
                  value={value.requirements}
                  onChange={(event) => set('requirements', event.target.value)}
                />
                <FieldDescription>
                  Preserved as canonical source text for Job Intelligence and evidence.
                </FieldDescription>
              </Field>
            </div>
            <Field>
              <FieldLabel htmlFor="benefits">Benefits</FieldLabel>
              <Textarea
                id="benefits"
                rows={4}
                value={value.benefits}
                onChange={(event) => set('benefits', event.target.value)}
              />
            </Field>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Employment and compensation</CardTitle>
          <CardDescription>
            Structured values stay separate from raw JD text for filtering and matching.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <FieldGroup>
            <div className="grid gap-4 md:grid-cols-2">
              <SelectField
                label="Employment type"
                value={value.employmentType}
                options={employmentOptions}
                onChange={(next) => set('employmentType', next)}
              />
              <SelectField
                label="Workplace type"
                value={value.workplaceType}
                options={workplaceOptions}
                onChange={(next) => set('workplaceType', next)}
              />
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <NumberField
                label="Minimum experience (months)"
                value={value.experienceMinMonths}
                onChange={(next) => set('experienceMinMonths', next)}
              />
              <NumberField
                label="Maximum experience (months)"
                value={value.experienceMaxMonths}
                onChange={(next) => set('experienceMaxMonths', next)}
              />
              <Field>
                <FieldLabel>Minimum education</FieldLabel>
                <Select
                  value={value.educationMinDegree || 'NOT_REQUIRED'}
                  onValueChange={(next) =>
                    next != null && set('educationMinDegree', next === 'NOT_REQUIRED' ? '' : next)
                  }
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {(selected) =>
                        educationOptions.find((item) => item.value === selected)?.label ??
                        'Not required'
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {educationOptions.map((item) => (
                      <SelectItem key={item.value} value={item.value}>
                        {item.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
            </div>
            <div className="grid gap-4 md:grid-cols-4">
              <NumberField
                label="Salary minimum"
                value={value.salaryMin}
                onChange={(next) => set('salaryMin', next)}
              />
              <NumberField
                label="Salary maximum"
                value={value.salaryMax}
                onChange={(next) => set('salaryMax', next)}
              />
              <Field>
                <FieldLabel htmlFor="salaryCurrency">Currency</FieldLabel>
                <Input
                  id="salaryCurrency"
                  maxLength={3}
                  placeholder="VND"
                  value={value.salaryCurrency}
                  onChange={(event) => set('salaryCurrency', event.target.value.toUpperCase())}
                />
              </Field>
              <Field>
                <FieldLabel htmlFor="applicationDeadline">Application deadline</FieldLabel>
                <Input
                  id="applicationDeadline"
                  type="datetime-local"
                  value={value.applicationDeadline}
                  onChange={(event) => set('applicationDeadline', event.target.value)}
                />
              </Field>
            </div>
          </FieldGroup>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="flex-row items-start justify-between gap-4">
          <div>
            <CardTitle>Locations</CardTitle>
            <CardDescription>
              One opening can have multiple candidate-facing locations.
            </CardDescription>
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              set('locations', [
                ...value.locations,
                { displayName: '', city: '', region: '', countryCode: '' },
              ])
            }
          >
            <Plus />
            Add location
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {value.locations.length === 0 ? (
            <p className="text-sm text-muted-foreground">No location specified.</p>
          ) : (
            value.locations.map((location, index) => (
              <div
                key={index}
                className="grid gap-3 rounded-lg border p-3 md:grid-cols-[2fr_1fr_1fr_100px_auto]"
              >
                <Input
                  aria-label={`Location ${index + 1} label`}
                  placeholder="Display label"
                  value={location.displayName}
                  onChange={(event) =>
                    updateLocation(value, onChange, index, 'displayName', event.target.value)
                  }
                />
                <Input
                  aria-label={`Location ${index + 1} city`}
                  placeholder="City"
                  value={location.city}
                  onChange={(event) =>
                    updateLocation(value, onChange, index, 'city', event.target.value)
                  }
                />
                <Input
                  aria-label={`Location ${index + 1} region`}
                  placeholder="Region"
                  value={location.region}
                  onChange={(event) =>
                    updateLocation(value, onChange, index, 'region', event.target.value)
                  }
                />
                <Input
                  aria-label={`Location ${index + 1} country`}
                  placeholder="VN"
                  maxLength={2}
                  value={location.countryCode}
                  onChange={(event) =>
                    updateLocation(
                      value,
                      onChange,
                      index,
                      'countryCode',
                      event.target.value.toUpperCase(),
                    )
                  }
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove location ${index + 1}`}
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

      <Card>
        <CardHeader>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <CardTitle>Canonical skills</CardTitle>
              <CardDescription>
                Review AI suggestions or select skills manually. Required/preferred remains
                recruiter-controlled.
              </CardDescription>
            </div>
            <Badge variant="secondary">{value.skills.length} selected</Badge>
          </div>
        </CardHeader>
        <CardContent>
          <ScrollArea className="h-72 rounded-lg border">
            <div className="grid gap-1 p-2 md:grid-cols-2">
              {skills.map((skill) => {
                const selected = value.skills.find((item) => item.skillId === skill.id);
                return (
                  <div
                    key={skill.id}
                    className="flex items-center gap-2 rounded-md px-3 py-2 text-xs hover:bg-muted"
                  >
                    <Checkbox
                      checked={Boolean(selected)}
                      onCheckedChange={() => toggleSkill(skill.id)}
                    />
                    <button
                      type="button"
                      className="flex-1 text-left"
                      onClick={() => toggleSkill(skill.id)}
                    >
                      {skill.name}
                    </button>
                    {selected ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => toggleSkillPriority(skill.id)}
                      >
                        {selected.isRequired ? 'Required' : 'Preferred'}
                      </Button>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </ScrollArea>
        </CardContent>
        <CardFooter className="justify-end border-t">
          <Button type="submit" disabled={saving}>
            {saving ? (
              <>
                <Spinner />
                Saving
              </>
            ) : (
              submitLabel
            )}
          </Button>
        </CardFooter>
      </Card>
    </form>
  );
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
  return (
    <Field>
      <FieldLabel>{label}</FieldLabel>
      <Select
        value={value || 'NOT_SET'}
        onValueChange={(next) => next != null && onChange(next === 'NOT_SET' ? '' : next)}
      >
        <SelectTrigger className="w-full">
          <SelectValue>
            {(selected) => options.find(([item]) => item === selected)?.[1] ?? 'Not set'}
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
