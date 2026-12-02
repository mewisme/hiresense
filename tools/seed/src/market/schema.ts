import type { WorkingSchedule } from './mappers.js';

export const SOURCE = 'topcv' as const;
export const SCHEMA_VERSION = 2 as const;

export type FailureCode =
  | 'AUTH_REQUIRED'
  | 'AUTH_FAILED'
  | 'AUTH_CHALLENGE'
  | 'RATE_LIMITED'
  | 'ACCESS_DENIED'
  | 'SELECTOR_DRIFT'
  | 'JOB_NOT_FOUND'
  | 'NAVIGATION_FAILED'
  | 'PARSE_FAILED';

export type EducationDegree = 'HIGH_SCHOOL' | 'ASSOCIATE' | 'BACHELOR' | 'MASTER' | 'DOCTORATE';
export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERNSHIP' | 'TEMPORARY';
export type WorkplaceType = 'ONSITE' | 'REMOTE' | 'HYBRID';
export type SeniorityLevel = 'INTERN' | 'ENTRY' | 'STAFF' | 'TEAM_LEAD' | 'MANAGER' | 'DIRECTOR';
export type SalaryPeriod = 'HOUR' | 'DAY' | 'WEEK' | 'MONTH' | 'YEAR';
export type BenefitKind = 'WELFARE' | 'ALLOWANCE' | 'SUPPORT';

export interface CategoryPath {
  l1: number;
  l2: number | null;
  l3: number | null;
}

export interface RawJobV2 {
  schemaVersion: 2;
  source: typeof SOURCE;
  externalJobId: string;
  sourceUrl: string;
  crawledAt: string;
  title: string;
  companyName: string;
  externalCompanyId: string;
  companyProfileUrl: string;
  companyLogoUrl: string | null;
  postedAt: string | null;
  deadline: string | null;
  salaryText: string | null;
  salaryLd: {
    min: number | null;
    max: number | null;
    currency: string | null;
    period: string | null;
    textValue: string | null;
  } | null;
  experienceLabel: string | null;
  experienceMonthsLd: number | null;
  managementExperienceLabel: string | null;
  locationHeader: string | null;
  addressLines: string[];
  ldAddress: {
    street: string | null;
    locality: string | null;
    region: string | null;
    postalCode: string | null;
    country: string | null;
  } | null;
  workingTime: string | null;
  /** workingTime parsed per line (weekdays + time range); absent in raw files written before it was added. */
  workingTimeParsed: WorkingSchedule[];
  howToApply: string | null;
  seniorityLabel: string | null;
  educationLabel: string | null;
  openingsLabel: string | null;
  openingsLd: number | null;
  workplaceLabel: string | null;
  employmentTypeLabel: string | null;
  employmentTypeLd: string | null;
  requirementChips: string[];
  skillsRequired: string[];
  skillsPreferred: string[];
  skillsLd: string[];
  industryKnowledge: string[];
  welfareTags: string[];
  allowanceTags: string[];
  supportTags: string[];
  categoryPaths: CategoryPath[];
  description: string | null;
  requirements: string | null;
  benefits: string | null;
}

export interface RawCompanyV2 {
  schemaVersion: 2;
  source: typeof SOURCE;
  externalCompanyId: string;
  sourceUrl: string;
  crawledAt: string;
  name: string;
  description: string | null;
  websiteUrl: string | null;
  address: string | null;
  sizeText: string | null;
  /** sizeText parsed to headcount bounds; absent in raw files written before it was added. */
  size: { min: number | null; max: number | null };
  industries: string[];
  logoUrl: string | null;
  coverUrl: string | null;
}

export interface NormalizedAsset {
  path: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  sha256: string;
  extension: 'jpg' | 'png' | 'webp';
}

export interface NormalizedLocation {
  displayName: string;
  city: string | null;
  region: string | null;
  countryCode: string | null;
  streetAddress: string | null;
  ward: string | null;
  postalCode: string | null;
  addressText: string | null;
}

export interface NormalizedJobV2 {
  schemaVersion: 2;
  source: typeof SOURCE;
  externalJobId: string;
  externalCompanyId: string;
  sourceUrl: string;
  crawledAt: string;
  sourceHash: string;
  slugBase: string;
  title: string;
  description: string;
  /** Line lists (requirements, benefits, workingTime, howToApply): one non-empty trimmed line per element, `[]` when absent. */
  requirements: string[];
  benefits: string[];
  employmentType: EmploymentType | null;
  workplaceType: WorkplaceType | null;
  experienceMinMonths: number | null;
  experienceMaxMonths: number | null;
  educationMinDegree: EducationDegree | null;
  seniorityLevel: SeniorityLevel | null;
  seniorityLabel: string | null;
  openings: number | null;
  genderRequirement: 'MALE' | 'FEMALE' | null;
  ageMin: number | null;
  ageMax: number | null;
  requirementTags: string[];
  managementExperienceMonths: number | null;
  salaryMin: number | null;
  salaryMax: number | null;
  salaryCurrency: string | null;
  salaryNegotiable: boolean;
  salaryPeriod: SalaryPeriod | null;
  salaryBasis: 'GROSS' | 'NET' | null;
  workingTime: string[];
  howToApply: string[];
  postedAt: string | null;
  deadline: string | null;
  locations: NormalizedLocation[];
  categoryPaths: CategoryPath[];
  industries: string[];
  skills: Array<{ name: string; isRequired: boolean }>;
  benefitTags: Array<{ name: string; kind: BenefitKind }>;
}

export interface NormalizedCompanyV2 {
  schemaVersion: 2;
  source: typeof SOURCE;
  externalCompanyId: string;
  sourceUrl: string;
  crawledAt: string;
  sourceHash: string;
  slugBase: string;
  name: string;
  description: string | null;
  websiteUrl: string | null;
  headquartersAddress: string | null;
  companySizeMin: number | null;
  companySizeMax: number | null;
  industries: string[];
  logoSourceUrl: string | null;
  logo: NormalizedAsset | null;
  cover: NormalizedAsset | null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function hasV2Header(value: Record<string, unknown>): boolean {
  return (
    value.schemaVersion === SCHEMA_VERSION &&
    value.source === SOURCE &&
    isNonEmptyString(value.externalCompanyId) &&
    typeof value.sourceUrl === 'string' &&
    typeof value.crawledAt === 'string'
  );
}

export function isRawJobV2(value: unknown): value is RawJobV2 {
  return (
    isRecord(value) &&
    hasV2Header(value) &&
    isNonEmptyString(value.externalJobId) &&
    isNonEmptyString(value.title) &&
    isNonEmptyString(value.companyName) &&
    isNonEmptyString(value.companyProfileUrl)
  );
}

export function isRawCompanyV2(value: unknown): value is RawCompanyV2 {
  return isRecord(value) && hasV2Header(value) && isNonEmptyString(value.name);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function isNormalizedJobV2(value: unknown): value is NormalizedJobV2 {
  return (
    isRecord(value) &&
    hasV2Header(value) &&
    isNonEmptyString(value.externalJobId) &&
    isNonEmptyString(value.sourceHash) &&
    typeof value.slugBase === 'string' &&
    isNonEmptyString(value.title) &&
    isNonEmptyString(value.description) &&
    isStringArray(value.requirements) &&
    isStringArray(value.benefits) &&
    isStringArray(value.workingTime) &&
    isStringArray(value.howToApply)
  );
}

export function isNormalizedCompanyV2(value: unknown): value is NormalizedCompanyV2 {
  return (
    isRecord(value) &&
    hasV2Header(value) &&
    isNonEmptyString(value.sourceHash) &&
    typeof value.slugBase === 'string' &&
    isNonEmptyString(value.name)
  );
}
