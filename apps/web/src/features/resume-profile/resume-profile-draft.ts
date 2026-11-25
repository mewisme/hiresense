import type {
  AdditionalCode,
  CefrLevel,
  ProfileField,
  ProfileSpan,
  ResumeProfile,
  ResumeProfileAdditional,
  ResumeProfileCertification,
  ResumeProfileCorrection,
  ResumeProfileLanguage,
  ResumeProfileLink,
  ResumeProfilePhone,
  ResumeProfileProject,
} from '@hiresense/types';

const CEFR_VALUES: readonly string[] = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'NATIVE'];
const ADDITIONAL_VALUES: readonly string[] = [
  'awards',
  'publications',
  'volunteering',
  'memberships',
  'extracurriculars',
  'interests',
  'references',
  'other',
];

export interface ProjectDraft {
  origin: ResumeProfileProject | null;
  name: string;
  role: string;
  description: string;
  highlights: string;
  technologies: string;
  urls: string;
}

export interface CertificationDraft {
  origin: ResumeProfileCertification | null;
  name: string;
  issuer: string;
  issueDateRaw: string;
  score: string;
}

export interface LanguageDraft {
  origin: ResumeProfileLanguage | null;
  name: string;
  proficiencyRaw: string;
  cefr: string;
  testName: string;
  testScore: string;
}

export interface AdditionalDraft {
  origin: ResumeProfileAdditional | null;
  code: string;
  heading: string;
  items: string;
}

/** Flat, string-only editing state for the correctable keys of a profile. */
export interface ProfileDraft {
  fullName: string;
  headline: string;
  address: string;
  emails: string[];
  phones: string[];
  links: string[];
  dateOfBirth: string;
  gender: string;
  maritalStatus: string;
  nationality: string;
  summaryTitle: string;
  summaryText: string;
  projects: ProjectDraft[];
  certifications: CertificationDraft[];
  languages: LanguageDraft[];
  additional: AdditionalDraft[];
}

const lines = (values: string[]) => values.join('\n');
const splitLines = (value: string) =>
  value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
const splitList = (value: string) =>
  value
    .split(/[,;]/)
    .map((item) => item.trim())
    .filter(Boolean);
const orNull = (value: string) => {
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
};

function span(text: string): ProfileSpan {
  return { text, start: null, end: null, page: null };
}

export function toDraft(profile: ResumeProfile): ProfileDraft {
  const { personal, sensitive, summary } = profile;
  return {
    fullName: personal.fullName?.value ?? '',
    headline: personal.headline?.value ?? '',
    address: personal.address?.value ?? '',
    emails: personal.emails.map((email) => email.value),
    phones: personal.phones.map((phone) => phone.value),
    links: personal.links.map((link) => link.url),
    dateOfBirth: sensitive.dateOfBirth?.value ?? '',
    gender: sensitive.gender?.value ?? '',
    maritalStatus: sensitive.maritalStatus?.value ?? '',
    nationality: sensitive.nationality?.value ?? '',
    summaryTitle: summary?.title ?? '',
    summaryText: summary?.text ?? '',
    projects: profile.projects.map((origin) => ({
      origin,
      name: origin.name ?? '',
      role: origin.role ?? '',
      description: origin.description ?? '',
      highlights: lines(origin.highlights),
      technologies: origin.technologies.join(', '),
      urls: lines(origin.urls),
    })),
    certifications: profile.certifications.map((origin) => ({
      origin,
      name: origin.name,
      issuer: origin.issuer ?? '',
      issueDateRaw: origin.issueDateRaw ?? '',
      score: origin.score ?? '',
    })),
    languages: profile.languages.map((origin) => ({
      origin,
      name: origin.name,
      proficiencyRaw: origin.proficiencyRaw ?? '',
      cefr: origin.cefr ?? '',
      testName: origin.testName ?? '',
      testScore: origin.testScore ?? '',
    })),
    additional: profile.additional.map((origin) => ({
      origin,
      code: origin.code,
      heading: origin.heading ?? '',
      items: lines(origin.items.map((item) => item.text)),
    })),
  };
}

export const newProjectDraft = (): ProjectDraft => ({
  origin: null,
  name: '',
  role: '',
  description: '',
  highlights: '',
  technologies: '',
  urls: '',
});
export const newCertificationDraft = (): CertificationDraft => ({
  origin: null,
  name: '',
  issuer: '',
  issueDateRaw: '',
  score: '',
});
export const newLanguageDraft = (): LanguageDraft => ({
  origin: null,
  name: '',
  proficiencyRaw: '',
  cefr: '',
  testName: '',
  testScore: '',
});
export const newAdditionalDraft = (): AdditionalDraft => ({
  origin: null,
  code: 'other',
  heading: '',
  items: '',
});

function toField(
  original: ProfileField<string> | null,
  value: string,
): ProfileField<string> | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (original && original.value === trimmed) return original;
  return { value: trimmed, evidence: span(trimmed) };
}

function nonEmptyUnique(values: string[]): string[] {
  return [...new Set(values.map((value) => value.trim()).filter(Boolean))];
}

function buildPersonal(profile: ResumeProfile, draft: ProfileDraft): ResumeProfile['personal'] {
  const { personal } = profile;
  const emails = nonEmptyUnique(draft.emails).map<ProfileField<string>>(
    (value) =>
      personal.emails.find((email) => email.value === value) ?? {
        value: value.toLowerCase(),
        evidence: span(value),
      },
  );
  const phones = nonEmptyUnique(draft.phones).map<ResumeProfilePhone>(
    (value) =>
      personal.phones.find((phone) => phone.value === value) ?? {
        value,
        e164: null,
        evidence: span(value),
      },
  );
  const links = nonEmptyUnique(draft.links).map<ResumeProfileLink>(
    (url) =>
      personal.links.find((link) => link.url === url) ?? {
        kind: 'WEBSITE',
        url,
        source: 'TEXT',
        evidence: null,
      },
  );
  return {
    fullName: toField(personal.fullName, draft.fullName),
    headline: toField(personal.headline, draft.headline),
    emails,
    phones,
    address: toField(personal.address, draft.address),
    links,
  };
}

function buildSummary(profile: ResumeProfile, draft: ProfileDraft): ResumeProfile['summary'] {
  const text = draft.summaryText.trim();
  if (!text) return null;
  const title = orNull(draft.summaryTitle);
  const original = profile.summary;
  if (original && original.text === text && original.title === title) return original;
  return { title, text, evidence: original?.evidence ?? span(text) };
}

function buildProjects(draft: ProfileDraft): ResumeProfileProject[] {
  const result: ResumeProfileProject[] = [];
  for (const item of draft.projects) {
    const name = orNull(item.name);
    const description = orNull(item.description);
    const highlights = splitLines(item.highlights);
    if (!name && !description && highlights.length === 0) continue;
    result.push({
      ordinal: result.length + 1,
      evidence: item.origin?.evidence ?? span(name ?? description ?? highlights[0] ?? ''),
      name,
      role: orNull(item.role),
      description,
      highlights,
      technologies: splitList(item.technologies),
      urls: splitLines(item.urls),
    });
  }
  return result;
}

function buildCertifications(draft: ProfileDraft): ResumeProfileCertification[] {
  const result: ResumeProfileCertification[] = [];
  for (const item of draft.certifications) {
    const name = item.name.trim();
    if (!name) continue;
    const issueDateRaw = orNull(item.issueDateRaw);
    const keepDate = !!item.origin && item.origin.issueDateRaw === issueDateRaw;
    result.push({
      ordinal: result.length + 1,
      evidence: item.origin?.evidence ?? span(name),
      name,
      issuer: orNull(item.issuer),
      issueDateRaw,
      issueDate: keepDate ? (item.origin?.issueDate ?? null) : null,
      issueDatePrecision: keepDate ? (item.origin?.issueDatePrecision ?? null) : null,
      score: orNull(item.score),
    });
  }
  return result;
}

function buildLanguages(draft: ProfileDraft): ResumeProfileLanguage[] {
  const result: ResumeProfileLanguage[] = [];
  for (const item of draft.languages) {
    const name = item.name.trim();
    if (!name) continue;
    result.push({
      ordinal: result.length + 1,
      evidence: item.origin?.evidence ?? span(name),
      name,
      proficiencyRaw: orNull(item.proficiencyRaw),
      cefr: CEFR_VALUES.includes(item.cefr) ? (item.cefr as CefrLevel) : null,
      testName: orNull(item.testName),
      testScore: orNull(item.testScore),
    });
  }
  return result;
}

function buildAdditional(draft: ProfileDraft): ResumeProfileAdditional[] {
  const result: ResumeProfileAdditional[] = [];
  for (const group of draft.additional) {
    const texts = splitLines(group.items);
    if (texts.length === 0) continue;
    result.push({
      code: (ADDITIONAL_VALUES.includes(group.code) ? group.code : 'other') as AdditionalCode,
      heading: orNull(group.heading),
      items: texts.map(
        (text) =>
          group.origin?.items.find((item) => item.text === text) ?? {
            text,
            rawDateRange: null,
            evidence: span(text),
          },
      ),
    });
  }
  return result;
}

function buildSensitive(profile: ResumeProfile, draft: ProfileDraft): ResumeProfile['sensitive'] {
  return {
    dateOfBirth: toField(profile.sensitive.dateOfBirth, draft.dateOfBirth),
    gender: toField(profile.sensitive.gender, draft.gender),
    maritalStatus: toField(profile.sensitive.maritalStatus, draft.maritalStatus),
    nationality: toField(profile.sensitive.nationality, draft.nationality),
  };
}

/** JSON with object keys sorted, so equality ignores key order. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, nested: unknown) =>
    nested && typeof nested === 'object' && !Array.isArray(nested)
      ? Object.fromEntries(Object.entries(nested).sort(([a], [b]) => a.localeCompare(b)))
      : nested,
  );
}

/** Returns only the top-level keys whose edited value differs from the base profile. */
export function buildCorrection(
  profile: ResumeProfile,
  draft: ProfileDraft,
): ResumeProfileCorrection {
  const next: Required<ResumeProfileCorrection> = {
    personal: buildPersonal(profile, draft),
    sensitive: buildSensitive(profile, draft),
    summary: buildSummary(profile, draft),
    projects: buildProjects(draft),
    certifications: buildCertifications(draft),
    languages: buildLanguages(draft),
    additional: buildAdditional(draft),
  };
  const correction: Record<string, unknown> = {};
  for (const key of Object.keys(next) as (keyof typeof next)[]) {
    if (canonical(next[key]) !== canonical(profile[key])) correction[key] = next[key];
  }
  return correction as ResumeProfileCorrection;
}
