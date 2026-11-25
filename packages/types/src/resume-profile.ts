export interface ProfileSpan {
  text: string;
  start: number | null;
  end: number | null;
  page: number | null;
}

export interface ProfileField<T> {
  value: T;
  evidence: ProfileSpan;
}

export type DatePrecision = 'YEAR' | 'MONTH' | 'DAY';

export type EmploymentType =
  'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'FREELANCE' | 'INTERNSHIP' | 'VOLUNTEER' | 'OTHER';

export type DegreeLevel = 'HIGH_SCHOOL' | 'ASSOCIATE' | 'BACHELOR' | 'MASTER' | 'DOCTORATE';

export type LinkKind =
  | 'LINKEDIN'
  | 'GITHUB'
  | 'GITLAB'
  | 'PORTFOLIO'
  | 'WEBSITE'
  | 'BEHANCE'
  | 'DRIBBBLE'
  | 'STACKOVERFLOW'
  | 'TWITTER'
  | 'FACEBOOK'
  | 'YOUTUBE'
  | 'SCHOLAR'
  | 'ORCID'
  | 'OTHER';

export type AdditionalCode =
  | 'awards'
  | 'publications'
  | 'volunteering'
  | 'memberships'
  | 'extracurriculars'
  | 'interests'
  | 'references'
  | 'other';

export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2' | 'NATIVE';

export interface ResumeProfilePhone extends ProfileField<string> {
  e164: string | null;
}

export interface ResumeProfileLink {
  kind: LinkKind;
  url: string;
  source: 'TEXT' | 'ANNOTATION' | 'BOTH';
  evidence: ProfileSpan | null;
}

export interface ResumeProfilePersonal {
  fullName: ProfileField<string> | null;
  headline: ProfileField<string> | null;
  emails: ProfileField<string>[];
  phones: ResumeProfilePhone[];
  address: ProfileField<string> | null;
  links: ResumeProfileLink[];
}

export interface ResumeProfileSensitive {
  dateOfBirth: ProfileField<string> | null;
  gender: ProfileField<string> | null;
  maritalStatus: ProfileField<string> | null;
  nationality: ProfileField<string> | null;
}

export interface ResumeProfileSummary {
  title: string | null;
  text: string;
  evidence: ProfileSpan;
}

export interface ResumeProfileExperience {
  ordinal: number;
  evidence: ProfileSpan;
  companyName: string | null;
  jobTitle: string | null;
  employmentType: EmploymentType | null;
  rawDateRange: string;
  startDate: string | null;
  startDatePrecision: DatePrecision | null;
  endDate: string | null;
  endDatePrecision: DatePrecision | null;
  isCurrent: boolean;
  experienceMonths: number;
  description: string | null;
  responsibilities: string[];
  technologies: string[];
}

export interface ResumeProfileGpa {
  raw: string;
  value: number | null;
  scale: number | null;
}

export interface ResumeProfileEducation {
  ordinal: number;
  evidence: ProfileSpan;
  institutionName: string | null;
  degree: string | null;
  degreeLevel: DegreeLevel | null;
  fieldOfStudy: string | null;
  rawDateRange: string | null;
  startDate: string | null;
  startDatePrecision: DatePrecision | null;
  endDate: string | null;
  endDatePrecision: DatePrecision | null;
  gpa: ResumeProfileGpa | null;
}

export interface ResumeProfileProject {
  ordinal: number;
  evidence: ProfileSpan;
  name: string | null;
  role: string | null;
  description: string | null;
  highlights: string[];
  technologies: string[];
  urls: string[];
}

export interface ResumeProfileCertification {
  ordinal: number;
  evidence: ProfileSpan;
  name: string;
  issuer: string | null;
  issueDateRaw: string | null;
  issueDate: string | null;
  issueDatePrecision: DatePrecision | null;
  score: string | null;
}

export interface ResumeProfileLanguage {
  ordinal: number;
  evidence: ProfileSpan;
  name: string;
  proficiencyRaw: string | null;
  cefr: CefrLevel | null;
  testName: string | null;
  testScore: string | null;
}

export interface ResumeProfileSkills {
  listed: { name: string; evidence: ProfileSpan }[];
  /** Canonical dictionary names. */
  recognized: string[];
}

export interface ResumeProfileAdditionalItem {
  text: string;
  rawDateRange: string | null;
  evidence: ProfileSpan;
}

export interface ResumeProfileAdditional {
  code: AdditionalCode;
  heading: string | null;
  items: ResumeProfileAdditionalItem[];
}

export interface ResumeProfileSection {
  code: string;
  title: string | null;
  start: number | null;
  end: number | null;
  page: number | null;
}

export interface ResumeProfileCareerGap {
  from: string;
  to: string;
  months: number;
}

export interface ResumeProfileDerived {
  referenceDate: string;
  totalExperienceMonthsSummed: number;
  totalExperienceMonthsUnique: number;
  hasOverlappingExperiences: boolean;
  careerGaps: ResumeProfileCareerGap[];
  highestDegreeLevel: DegreeLevel | null;
  earliestExperienceStart: string | null;
  latestExperienceEnd: string | null;
}

export interface ResumeProfileQuality {
  extractionPath: 'llm' | 'rule';
  warnings: string[];
  dropped: {
    experiences: number;
    educations: number;
    projects: number;
    certifications: number;
  };
}

export interface ResumeProfileSource {
  text: string;
  pages: { page: number; start: number; end: number }[];
  unmapped: ProfileSpan[];
}

export interface ResumeProfile {
  schemaVersion: 'profile-1';
  detectedLanguage: 'vi' | 'en' | 'mixed' | null;
  personal: ResumeProfilePersonal;
  sensitive: ResumeProfileSensitive;
  summary: ResumeProfileSummary | null;
  experiences: ResumeProfileExperience[];
  educations: ResumeProfileEducation[];
  projects: ResumeProfileProject[];
  certifications: ResumeProfileCertification[];
  languages: ResumeProfileLanguage[];
  skills: ResumeProfileSkills;
  additional: ResumeProfileAdditional[];
  /** Offsets only, no text. */
  sections: ResumeProfileSection[];
  derived: ResumeProfileDerived;
  quality: ResumeProfileQuality;
  source?: ResumeProfileSource | null;
}

/**
 * Candidate corrections replace whole top-level keys of the base profile.
 * Experiences, educations, skills, derived values, sections and quality feed
 * matching and are not correctable.
 */
export type ResumeProfileCorrection = Partial<
  Pick<
    ResumeProfile,
    | 'personal'
    | 'sensitive'
    | 'summary'
    | 'projects'
    | 'certifications'
    | 'languages'
    | 'additional'
  >
>;

export type ResumeProfileNotice = 'PARTIAL_EXTRACTION';

export type RecruiterResumeProfile = Omit<ResumeProfile, 'sensitive' | 'quality' | 'source'>;

export type RecruiterResumeProfileView =
  | {
      status: 'READY';
      /** `additional` has `references` entries removed. */
      profile: RecruiterResumeProfile;
      notices: ResumeProfileNotice[];
    }
  | { status: 'UNAVAILABLE' };

export type CandidateResumeProfileView =
  | {
      status: 'READY';
      /** publicId of the resume_parse_profiles row. */
      profileId: string;
      profile: ResumeProfile;
      corrected: boolean;
    }
  | { status: 'UNAVAILABLE' };
