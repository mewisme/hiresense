import type { JobPersonalizationDetails, JobPersonalizationMeta } from '@hiresense/types';

export interface PublicJobListItem {
  id: string;
  slug: string;
  status: string;
  firstPublishedAt: string | null;
  company: {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    websiteUrl: string | null;
    headquartersAddress: string | null;
    logoUrl: string | null;
  };
  version: {
    id: string;
    versionNo: number;
    title: string;
    summary: string | null;
    description: string;
    responsibilities: string | null;
    requirements: string[];
    benefits: string[];
    softSkills: string[];
    employmentType: string | null;
    workplaceType: string | null;
    experienceMinMonths: number | null;
    experienceMaxMonths: number | null;
    educationMinDegree: string | null;
    salaryMin: string | null;
    salaryMax: string | null;
    salaryCurrency: string | null;
    applicationDeadline: string | null;
    publishedAt: string | null;
    seniorityLevel: string | null;
    seniorityLabel: string | null;
    openings: number | null;
    genderRequirement: string | null;
    ageMin: number | null;
    ageMax: number | null;
    requirementTags: string[];
    salaryNegotiable: boolean;
    salaryPeriod: string | null;
    salaryBasis: string | null;
    workingTime: string[];
    howToApply: string[];
    managementExperienceMonths: number | null;
    categories: Array<{ id: string; name: string; path: string[] }>;
    industries: Array<{ id: string; name: string }>;
    benefitTags: Array<{ name: string; kind: 'WELFARE' | 'ALLOWANCE' | 'SUPPORT' }>;
    locations: Array<{
      displayName: string;
      city: string | null;
      region: string | null;
      countryCode: string | null;
      streetAddress: string | null;
      ward: string | null;
      postalCode: string | null;
      addressText: string | null;
    }>;
    skills: Array<{
      skillId: string;
      name: string;
      importance: number;
      isRequired: boolean;
      weight: string;
      minExperienceMonths: number | null;
    }>;
  };
}

export interface PublicJobsResponse {
  items: PublicJobListItem[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}

/** Candidate relevance list: the public contract plus per-job reasons and list status. */
export type PersonalizedJobListItem = PublicJobListItem & {
  personalization: JobPersonalizationDetails;
};
export type PersonalizedJobsResponse = Omit<PublicJobsResponse, 'items'> & {
  items: PersonalizedJobListItem[];
  personalization: JobPersonalizationMeta;
};

export interface JobFacets {
  industries: Array<{ id: string; name: string; count: number }>;
  locations: Array<{ id: string; name: string; count: number }>;
  employmentTypes: Array<{ value: string; count: number }>;
  workplaceTypes: Array<{ value: string; count: number }>;
  skills: Array<{ id: string; name: string; count: number }>;
}

export interface PublicCompany {
  id: string;
  name: string;
  slug: string;
  description: string | null;
  websiteUrl: string | null;
  headquartersAddress: string | null;
  logoUrl: string | null;
  companySizeMin: number | null;
  companySizeMax: number | null;
  industries: Array<{ id: string; name: string }>;
  activeJobCount: number;
}

export interface PublicCompaniesResponse {
  items: PublicCompany[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}
