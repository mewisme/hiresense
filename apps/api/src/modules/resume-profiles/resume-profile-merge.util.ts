import type {
  RecruiterResumeProfile,
  ResumeProfile,
  ResumeProfileCorrection,
  ResumeProfileNotice,
} from '@hiresense/types';
import { BadRequestException } from '@nestjs/common';

export const RESUME_PROFILE_CORRECTABLE_KEYS = [
  'personal',
  'sensitive',
  'summary',
  'projects',
  'certifications',
  'languages',
  'additional',
] as const;

const MAX_STRING_LENGTH = 5000;
const MAX_ARRAY_ITEMS = 50;

/** Replaces whole top-level keys of the base profile with the correction's. */
export function applyCorrection(
  base: ResumeProfile,
  correction: ResumeProfileCorrection | null | undefined,
): ResumeProfile {
  if (!correction) return base;
  const merged: ResumeProfile = { ...base };
  const target = merged as unknown as Record<string, unknown>;
  const source = correction as Record<string, unknown>;
  for (const key of RESUME_PROFILE_CORRECTABLE_KEYS)
    if (Object.prototype.hasOwnProperty.call(source, key))
      target[key] = source[key];
  return merged;
}

export function toRecruiterProfileView(
  profile: ResumeProfile,
): RecruiterResumeProfile {
  const {
    sensitive: _sensitive,
    quality: _quality,
    source: _source,
    ...rest
  } = profile;
  return {
    ...rest,
    additional: profile.additional.filter(
      (section) => section.code !== 'references',
    ),
  };
}

export function recruiterNotices(
  profile: ResumeProfile,
): ResumeProfileNotice[] {
  const { quality } = profile;
  if (!quality) return [];
  const dropped = Object.values(quality.dropped ?? {}).some(
    (count) => typeof count === 'number' && count > 0,
  );
  return quality.extractionPath === 'rule' || dropped
    ? ['PARTIAL_EXTRACTION']
    : [];
}

type Guard = (value: unknown, path: string) => unknown;

function invalid(path: string): never {
  throw new BadRequestException(`Invalid correction field: ${path}`);
}

const str: Guard = (value, path) => {
  if (typeof value !== 'string' || value.length > MAX_STRING_LENGTH)
    invalid(path);
  return value;
};

const url: Guard = (value, path) => {
  const text = str(value, path) as string;
  if (!/^(https?:\/\/|mailto:)/i.test(text)) invalid(path);
  return text;
};

const int: Guard = (value, path) => {
  if (typeof value !== 'number' || !Number.isInteger(value)) invalid(path);
  return value;
};

const nullable =
  (guard: Guard): Guard =>
  (value, path) =>
    value === null ? null : guard(value, path);

const oneOf =
  (values: readonly string[]): Guard =>
  (value, path) => {
    if (typeof value !== 'string' || !values.includes(value)) invalid(path);
    return value;
  };

const array =
  (guard: Guard): Guard =>
  (value, path) => {
    if (!Array.isArray(value) || value.length > MAX_ARRAY_ITEMS) invalid(path);
    return value.map((item, index) => guard(item, `${path}[${index}]`));
  };

const object =
  (shape: Record<string, Guard>): Guard =>
  (value, path) => {
    if (!value || typeof value !== 'object' || Array.isArray(value))
      invalid(path);
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record))
      if (!Object.prototype.hasOwnProperty.call(shape, key))
        invalid(`${path}.${key}`);
    const result: Record<string, unknown> = {};
    for (const [key, guard] of Object.entries(shape)) {
      if (!Object.prototype.hasOwnProperty.call(record, key))
        invalid(`${path}.${key}`);
      result[key] = guard(record[key], `${path}.${key}`);
    }
    return result;
  };

const span = object({
  text: str,
  start: nullable(int),
  end: nullable(int),
  page: nullable(int),
});
const field = (guard: Guard) => object({ value: guard, evidence: span });
const nullableStr = nullable(str);
const datePrecision = nullable(oneOf(['YEAR', 'MONTH', 'DAY']));

const GUARDS: Record<(typeof RESUME_PROFILE_CORRECTABLE_KEYS)[number], Guard> =
  {
    personal: object({
      fullName: nullable(field(str)),
      headline: nullable(field(str)),
      emails: array(field(str)),
      phones: array(object({ value: str, evidence: span, e164: nullableStr })),
      address: nullable(field(str)),
      links: array(
        object({
          kind: oneOf([
            'LINKEDIN',
            'GITHUB',
            'GITLAB',
            'PORTFOLIO',
            'WEBSITE',
            'BEHANCE',
            'DRIBBBLE',
            'STACKOVERFLOW',
            'TWITTER',
            'FACEBOOK',
            'YOUTUBE',
            'SCHOLAR',
            'ORCID',
            'OTHER',
          ]),
          url,
          source: oneOf(['TEXT', 'ANNOTATION', 'BOTH']),
          evidence: nullable(span),
        }),
      ),
    }),
    sensitive: object({
      dateOfBirth: nullable(field(str)),
      gender: nullable(field(str)),
      maritalStatus: nullable(field(str)),
      nationality: nullable(field(str)),
    }),
    summary: nullable(
      object({ title: nullableStr, text: str, evidence: span }),
    ),
    projects: array(
      object({
        ordinal: int,
        evidence: span,
        name: nullableStr,
        role: nullableStr,
        description: nullableStr,
        highlights: array(str),
        technologies: array(str),
        urls: array(url),
      }),
    ),
    certifications: array(
      object({
        ordinal: int,
        evidence: span,
        name: str,
        issuer: nullableStr,
        issueDateRaw: nullableStr,
        issueDate: nullableStr,
        issueDatePrecision: datePrecision,
        score: nullableStr,
      }),
    ),
    languages: array(
      object({
        ordinal: int,
        evidence: span,
        name: str,
        proficiencyRaw: nullableStr,
        cefr: nullable(oneOf(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'NATIVE'])),
        testName: nullableStr,
        testScore: nullableStr,
      }),
    ),
    additional: array(
      object({
        code: oneOf([
          'awards',
          'publications',
          'volunteering',
          'memberships',
          'extracurriculars',
          'interests',
          'references',
          'other',
        ]),
        heading: nullableStr,
        items: array(
          object({ text: str, rawDateRange: nullableStr, evidence: span }),
        ),
      }),
    ),
  };

/** Allowlists keys and structure of a candidate-supplied correction. */
export function sanitizeResumeProfileCorrection(
  input: unknown,
): ResumeProfileCorrection {
  if (!input || typeof input !== 'object' || Array.isArray(input))
    throw new BadRequestException('Correction must be an object');
  const record = input as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length === 0)
    throw new BadRequestException('Correction must contain at least one key');
  const result: Record<string, unknown> = {};
  for (const key of keys) {
    if (!(RESUME_PROFILE_CORRECTABLE_KEYS as readonly string[]).includes(key))
      throw new BadRequestException(`Unsupported correction key: ${key}`);
    result[key] = GUARDS[key as keyof typeof GUARDS](record[key], key);
  }
  return result as ResumeProfileCorrection;
}
