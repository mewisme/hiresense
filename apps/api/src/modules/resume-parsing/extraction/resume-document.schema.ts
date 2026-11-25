/**
 * Strict Zod mirrors of the former Pydantic schemas (`schemas/resume_*.py`,
 * `llm/api_resume_prompt.py`). No coercion anywhere: a value either has the
 * declared type or the whole document is rejected.
 */
import { z } from 'zod';
import { codePointLength } from './source-text.util';

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export function isIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)
  );
}

const isoDate = z
  .string()
  .refine(isIsoDate, 'Expected an ISO date (YYYY-MM-DD)');
const nonNegativeInt = z.number().int().min(0);
const nullable = <T extends z.ZodType>(schema: T) => schema.nullable();

/* -------------------------------------------------------------------------- */
/* Requests                                                                   */
/* -------------------------------------------------------------------------- */

export const MAX_RESUME_TEXT_LENGTH = 500_000;

const skillDictionaryItem = z.strictObject({
  id: z.string().min(1).max(100),
  name: z.string().min(1).max(200),
  normalizedName: z.string().min(1).max(200),
  isSoft: z.boolean().optional(),
});

const skillAliasItem = z.strictObject({
  skillId: z.string().min(1).max(100),
  alias: z.string().min(1).max(200),
});

const pageSpan = z.strictObject({
  page: z.number().int().min(1),
  start: nonNegativeInt,
  end: nonNegativeInt,
});

export const ResumeProfileRequestSchema = z.strictObject({
  text: z
    .string()
    .min(1)
    .refine(
      (value) => codePointLength(value) <= MAX_RESUME_TEXT_LENGTH,
      'Resume text exceeds the supported length',
    ),
  referenceDate: isoDate,
  skills: z.array(skillDictionaryItem).max(5_000),
  aliases: z.array(skillAliasItem).max(10_000),
  pages: z.array(pageSpan).max(200).optional(),
  links: z.array(z.string()).max(500).optional(),
});

/* -------------------------------------------------------------------------- */
/* Remote full-document extraction contract (`resume-api-document-v1`)         */
/* -------------------------------------------------------------------------- */

export const SECTION_CODES = [
  'header',
  'summary',
  'experience',
  'education',
  'skills',
  'projects',
  'certifications',
  'languages',
  'awards',
  'other',
] as const;

export const ADDITIONAL_CODES = [
  'awards',
  'publications',
  'volunteering',
  'memberships',
  'extracurriculars',
  'interests',
  'references',
  'other',
] as const;

const evidenceFields = {
  evidence_text: z.string().min(1),
  evidence_start: nullable(nonNegativeInt),
  evidence_end: nullable(nonNegativeInt),
};

const profileEvidenceFields = {
  evidenceText: z.string().min(1),
  evidenceStart: nullable(nonNegativeInt),
  evidenceEnd: nullable(nonNegativeInt),
};

const nullableString = z.string().nullable();

const sectionsField = z.array(
  z.strictObject({
    code: z.enum(SECTION_CODES),
    title: nullableString,
    /** Exact first line (<= 80 chars) of the section; never its full text. */
    starts_with: z.string(),
  }),
);
const experiencesField = z.array(
  z.strictObject({
    ...evidenceFields,
    company_name: nullableString,
    job_title: nullableString,
    raw_date_range: nullableString,
    description: nullableString,
    responsibilities: z.array(z.string()),
  }),
);
const educationsField = z.array(
  z.strictObject({
    ...evidenceFields,
    institution_name: nullableString,
    degree: nullableString,
    field_of_study: nullableString,
    start_date: nullableString,
    end_date: nullableString,
  }),
);
const skillsField = z.array(
  z.strictObject({
    ...evidenceFields,
    evidence_text: z
      .string()
      .min(1)
      .refine((value) => codePointLength(value) <= 500)
      .meta({ maxLength: 500 }),
    skill_id: z.string().min(1).max(100),
    matched_text: z
      .string()
      .min(1)
      .refine((value) => codePointLength(value) <= 200)
      .meta({ maxLength: 200 }),
  }),
);
const detectedLanguageField = z.enum(['vi', 'en', 'mixed']).nullable();
const headerField = z.strictObject({
  fullName: nullableString,
  headline: nullableString,
  addressLine: nullableString,
  evidenceText: nullableString,
  evidenceStart: nullable(nonNegativeInt),
  evidenceEnd: nullable(nonNegativeInt),
  sensitive: z.strictObject({
    dateOfBirth: nullableString,
    gender: nullableString,
    maritalStatus: nullableString,
    nationality: nullableString,
  }),
});
const summaryField = z
  .strictObject({
    ...profileEvidenceFields,
    title: nullableString,
    text: z.string(),
  })
  .nullable();
const projectsField = z.array(
  z.strictObject({
    ...profileEvidenceFields,
    name: nullableString,
    role: nullableString,
    description: nullableString,
    highlights: z.array(z.string()),
  }),
);
const certificationsField = z.array(
  z.strictObject({
    ...profileEvidenceFields,
    name: nullableString,
    issuer: nullableString,
    issueDateRaw: nullableString,
    score: nullableString,
  }),
);
const languagesField = z.array(
  z.strictObject({
    ...profileEvidenceFields,
    name: nullableString,
    proficiencyRaw: nullableString,
    testName: nullableString,
    testScore: nullableString,
  }),
);
const listedSkillsField = z.array(
  z.strictObject({ ...profileEvidenceFields, name: z.string() }),
);
const additionalField = z.array(
  z.strictObject({
    code: z.enum(ADDITIONAL_CODES),
    heading: nullableString,
    items: z.array(
      z.strictObject({
        ...profileEvidenceFields,
        text: z.string(),
        rawDateRange: nullableString,
      }),
    ),
  }),
);

export const ApiResumeDocumentSchema = z.strictObject({
  detected_language: detectedLanguageField,
  suggestedName: nullableString,
  sections: sectionsField,
  experiences: experiencesField,
  educations: educationsField,
  skills: skillsField,
  profile: z.strictObject({
    header: headerField,
    summary: summaryField,
    projects: projectsField,
    certifications: certificationsField,
    languages: languagesField,
    listedSkills: listedSkillsField,
    additional: additionalField,
  }),
});

/**
 * The remote document is generated as independent parts, concurrently: the
 * wall time of one extraction is the slowest part instead of the sum, and each
 * part stays far below the output-token cap. Parts merge back into exactly the
 * `ApiResumeDocumentSchema` shape before grounding.
 */
export const API_RESUME_PART_CODES = [
  'structure',
  'experiences',
  'skills',
  'profileCore',
  'profileExtra',
  'listedSkills',
] as const;
export type ApiResumePartCode = (typeof API_RESUME_PART_CODES)[number];

export const ApiResumePartSchemas = {
  structure: z.strictObject({
    detected_language: detectedLanguageField,
    sections: sectionsField,
    educations: educationsField,
  }),
  experiences: z.strictObject({ experiences: experiencesField }),
  skills: z.strictObject({ skills: skillsField }),
  profileCore: z.strictObject({
    suggestedName: nullableString,
    profile: z.strictObject({
      header: headerField,
      summary: summaryField,
      languages: languagesField,
      certifications: certificationsField,
    }),
  }),
  profileExtra: z.strictObject({
    profile: z.strictObject({
      projects: projectsField,
      additional: additionalField,
    }),
  }),
  listedSkills: z.strictObject({
    profile: z.strictObject({ listedSkills: listedSkillsField }),
  }),
} as const satisfies Record<ApiResumePartCode, z.ZodType>;

export type ApiResumeParts = {
  [K in ApiResumePartCode]: z.infer<(typeof ApiResumePartSchemas)[K]>;
};

/** Merge validated parts (skills already concatenated across catalog chunks). */
export function mergeApiResumeParts(parts: ApiResumeParts): ApiResumeDocument {
  return {
    detected_language: parts.structure.detected_language,
    suggestedName: parts.profileCore.suggestedName,
    sections: parts.structure.sections,
    experiences: parts.experiences.experiences,
    educations: parts.structure.educations,
    skills: parts.skills.skills,
    profile: {
      header: parts.profileCore.profile.header,
      summary: parts.profileCore.profile.summary,
      languages: parts.profileCore.profile.languages,
      certifications: parts.profileCore.profile.certifications,
      projects: parts.profileExtra.profile.projects,
      additional: parts.profileExtra.profile.additional,
      listedSkills: parts.listedSkills.profile.listedSkills,
    },
  };
}

export type ApiResumeDocument = z.infer<typeof ApiResumeDocumentSchema>;

type JsonSchema = Record<string, unknown>;

/**
 * Provider-facing JSON Schema: `$schema` and Zod's safe-integer bound are
 * dropped and `type: [X, "null"]` is expressed as `anyOf`, the shape the
 * Pydantic-generated schema used and every supported provider accepts.
 */
export function toProviderJsonSchema(schema: z.ZodType): JsonSchema {
  const raw = z.toJSONSchema(schema) as JsonSchema;
  return normalizeJsonSchema(raw) as JsonSchema;
}

function normalizeJsonSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(normalizeJsonSchema);
  if (!node || typeof node !== 'object') return node;
  const source = node as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(source)) {
    if (key === '$schema') continue;
    if (key === 'maximum' && value === Number.MAX_SAFE_INTEGER) continue;
    result[key] = normalizeJsonSchema(value);
  }
  const type = result.type;
  if (Array.isArray(type) && type.includes('null') && type.length === 2) {
    const base = type.find((item) => item !== 'null');
    const { type: _type, ...rest } = result;
    return { anyOf: [{ ...rest, type: base }, { type: 'null' }] };
  }
  return result;
}

export const API_RESUME_PART_JSON_SCHEMAS = Object.fromEntries(
  API_RESUME_PART_CODES.map((code) => [
    code,
    toProviderJsonSchema(ApiResumePartSchemas[code]),
  ]),
) as Record<ApiResumePartCode, JsonSchema>;

/* -------------------------------------------------------------------------- */
/* Profile section passes (local/Rule path)                                    */
/* -------------------------------------------------------------------------- */

export const PROFILE_SECTION_CODES = [
  'header',
  'projects',
  'certifications',
] as const;
export type ProfileSectionCode = (typeof PROFILE_SECTION_CODES)[number];
export const MAX_PROFILE_ENTRIES = 30;

function objectSchema(properties: Record<string, unknown>): JsonSchema {
  return {
    type: 'object',
    properties,
    required: Object.keys(properties),
    additionalProperties: false,
  };
}

const NULLABLE_STRING = { anyOf: [{ type: 'string' }, { type: 'null' }] };

export function buildProfileSectionSchema(code: string): JsonSchema {
  let entry: JsonSchema;
  if (code === 'header') {
    return objectSchema({
      fullName: NULLABLE_STRING,
      headline: NULLABLE_STRING,
      addressLine: NULLABLE_STRING,
    });
  }
  if (code === 'projects') {
    entry = objectSchema({
      evidenceText: { type: 'string' },
      name: { type: 'string' },
      role: NULLABLE_STRING,
      description: NULLABLE_STRING,
      highlights: { type: 'array', items: { type: 'string' } },
    });
  } else if (code === 'certifications') {
    entry = objectSchema({
      evidenceText: { type: 'string' },
      name: { type: 'string' },
      issuer: NULLABLE_STRING,
    });
  } else {
    throw new Error(`Unsupported profile section: ${code}`);
  }
  return objectSchema({
    entries: { type: 'array', items: entry, maxItems: MAX_PROFILE_ENTRIES },
  });
}

/* -------------------------------------------------------------------------- */
/* Responses (internal consumers: persistence, product views)                  */
/* -------------------------------------------------------------------------- */

const evidenceSpan = z.strictObject({
  text: z.string(),
  start: nullable(z.number().int()),
  end: nullable(z.number().int()),
  page: nullable(z.number().int()),
});

const intelligenceSection = z.strictObject({
  code: z.string(),
  title: nullableString,
  text: z.string(),
  evidence: z.array(evidenceSpan),
});

const skillMatch = z.strictObject({
  skillId: z.string(),
  matchedText: z.string(),
  evidenceText: z.string(),
  confidence: z.number().min(0).max(1),
});

const datePrecision = z.enum(['YEAR', 'MONTH', 'DAY']);
const employmentType = z.enum([
  'FULL_TIME',
  'PART_TIME',
  'CONTRACT',
  'FREELANCE',
  'INTERNSHIP',
  'VOLUNTEER',
  'OTHER',
]);
const degreeLevel = z.enum([
  'HIGH_SCHOOL',
  'ASSOCIATE',
  'BACHELOR',
  'MASTER',
  'DOCTORATE',
]);

const intelligenceExperience = z.strictObject({
  companyName: nullableString,
  jobTitle: nullableString,
  employmentType: employmentType.nullable(),
  startDate: isoDate,
  startDatePrecision: datePrecision.nullable(),
  endDate: isoDate.nullable(),
  endDatePrecision: datePrecision.nullable(),
  isCurrent: z.boolean(),
  description: nullableString,
  responsibilities: z.array(z.string()),
  rawDateRange: z.string(),
  experienceMonths: nonNegativeInt,
  ordinal: nonNegativeInt,
  confidence: z.number().min(0).max(1),
});

const intelligenceEducation = z.strictObject({
  institutionName: nullableString,
  degree: nullableString,
  degreeLevel: degreeLevel.nullable(),
  fieldOfStudy: nullableString,
  rawDateRange: nullableString,
  startDate: isoDate.nullable(),
  startDatePrecision: datePrecision.nullable(),
  endDate: isoDate.nullable(),
  endDatePrecision: datePrecision.nullable(),
  description: nullableString,
  ordinal: nonNegativeInt,
  confidence: z.number().min(0).max(1),
});

export const ResumeIntelligenceResponseSchema = z.strictObject({
  version: z.literal('2'),
  detectedLanguage: nullableString,
  sections: z.array(intelligenceSection),
  skills: z.array(skillMatch),
  experiences: z.array(intelligenceExperience),
  educations: z.array(intelligenceEducation),
  experienceSummary: z.strictObject({
    summedMonths: nonNegativeInt,
    uniqueMonths: nonNegativeInt,
  }),
  warnings: z.array(z.string()),
});

const profileSpan = z.strictObject({
  text: z.string(),
  start: nullable(z.number().int()),
  end: nullable(z.number().int()),
  page: nullable(z.number().int()),
});
const profileField = z.strictObject({
  value: z.string(),
  evidence: profileSpan,
});
const linkKind = z.enum([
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
]);
const cefr = z.enum(['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'NATIVE']);

export const ResumeProfileSchema = z.strictObject({
  schemaVersion: z.literal('profile-1'),
  detectedLanguage: z.enum(['vi', 'en', 'mixed']).nullable(),
  personal: z.strictObject({
    fullName: profileField.nullable(),
    headline: profileField.nullable(),
    emails: z.array(profileField),
    phones: z.array(
      z.strictObject({
        value: z.string(),
        evidence: profileSpan,
        e164: nullableString,
      }),
    ),
    address: profileField.nullable(),
    links: z.array(
      z.strictObject({
        kind: linkKind,
        url: z.string(),
        source: z.enum(['TEXT', 'ANNOTATION', 'BOTH']),
        evidence: profileSpan.nullable(),
      }),
    ),
  }),
  sensitive: z.strictObject({
    dateOfBirth: profileField.nullable(),
    gender: profileField.nullable(),
    maritalStatus: profileField.nullable(),
    nationality: profileField.nullable(),
  }),
  summary: z
    .strictObject({
      title: nullableString,
      text: z.string(),
      evidence: profileSpan,
    })
    .nullable(),
  experiences: z.array(
    z.strictObject({
      ordinal: z.number().int(),
      evidence: profileSpan,
      companyName: nullableString,
      jobTitle: nullableString,
      employmentType: employmentType.nullable(),
      rawDateRange: z.string(),
      startDate: nullableString,
      startDatePrecision: datePrecision.nullable(),
      endDate: nullableString,
      endDatePrecision: datePrecision.nullable(),
      isCurrent: z.boolean(),
      experienceMonths: z.number().int(),
      description: nullableString,
      responsibilities: z.array(z.string()),
      technologies: z.array(z.string()),
    }),
  ),
  educations: z.array(
    z.strictObject({
      ordinal: z.number().int(),
      evidence: profileSpan,
      institutionName: nullableString,
      degree: nullableString,
      degreeLevel: degreeLevel.nullable(),
      fieldOfStudy: nullableString,
      rawDateRange: nullableString,
      startDate: nullableString,
      startDatePrecision: datePrecision.nullable(),
      endDate: nullableString,
      endDatePrecision: datePrecision.nullable(),
      gpa: z
        .strictObject({
          raw: z.string(),
          value: z.number().nullable(),
          scale: z.number().nullable(),
        })
        .nullable(),
    }),
  ),
  projects: z.array(
    z.strictObject({
      ordinal: z.number().int(),
      evidence: profileSpan,
      name: nullableString,
      role: nullableString,
      description: nullableString,
      highlights: z.array(z.string()),
      technologies: z.array(z.string()),
      urls: z.array(z.string()),
    }),
  ),
  certifications: z.array(
    z.strictObject({
      ordinal: z.number().int(),
      evidence: profileSpan,
      name: z.string(),
      issuer: nullableString,
      issueDateRaw: nullableString,
      issueDate: nullableString,
      issueDatePrecision: datePrecision.nullable(),
      score: nullableString,
    }),
  ),
  languages: z.array(
    z.strictObject({
      ordinal: z.number().int(),
      evidence: profileSpan,
      name: z.string(),
      proficiencyRaw: nullableString,
      cefr: cefr.nullable(),
      testName: nullableString,
      testScore: nullableString,
    }),
  ),
  skills: z.strictObject({
    listed: z.array(
      z.strictObject({ name: z.string(), evidence: profileSpan }),
    ),
    recognized: z.array(z.string()),
  }),
  additional: z.array(
    z.strictObject({
      code: z.enum(ADDITIONAL_CODES),
      heading: nullableString,
      items: z.array(
        z.strictObject({
          text: z.string(),
          rawDateRange: nullableString,
          evidence: profileSpan,
        }),
      ),
    }),
  ),
  sections: z.array(
    z.strictObject({
      code: z.string(),
      title: nullableString,
      start: nullable(z.number().int()),
      end: nullable(z.number().int()),
      page: nullable(z.number().int()),
    }),
  ),
  derived: z.strictObject({
    referenceDate: z.string(),
    totalExperienceMonthsSummed: z.number().int(),
    totalExperienceMonthsUnique: z.number().int(),
    hasOverlappingExperiences: z.boolean(),
    careerGaps: z.array(
      z.strictObject({
        from: z.string(),
        to: z.string(),
        months: z.number().int(),
      }),
    ),
    highestDegreeLevel: degreeLevel.nullable(),
    earliestExperienceStart: nullableString,
    latestExperienceEnd: nullableString,
  }),
  quality: z.strictObject({
    extractionPath: z.enum(['llm', 'rule']),
    warnings: z.array(z.string()),
    dropped: z.strictObject({
      experiences: z.number().int(),
      educations: z.number().int(),
      projects: z.number().int(),
      certifications: z.number().int(),
    }),
  }),
  source: z
    .strictObject({
      text: z.string(),
      pages: z.array(pageSpan),
      unmapped: z.array(profileSpan),
    })
    .nullable()
    .optional(),
});
