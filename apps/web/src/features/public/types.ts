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
  };
  version: {
    id: string;
    versionNo: number;
    title: string;
    summary: string | null;
    description: string;
    responsibilities: string | null;
    requirements: string | null;
    benefits: string | null;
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
    locations: Array<{
      displayName: string;
      city: string | null;
      region: string | null;
      countryCode: string | null;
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

export interface JobFacets {
  industries: Array<{ id: string; name: string; count: number }>;
  locations: Array<{ name: string; countryCode: string | null; count: number }>;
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
  companySizeMin: number | null;
  companySizeMax: number | null;
  industries: Array<{ id: string; name: string }>;
  activeJobCount: number;
}

export interface PublicCompaniesResponse {
  items: PublicCompany[];
  pagination: { page: number; limit: number; total: number; totalPages: number };
}
