import type { Prisma } from '../../../generated/prisma/client';
import { buildCompanyLogoUrl } from '../../companies/utils/company-logo-url.util';
import type {
  publicJobCompanyInclude,
  publicJobVersionInclude,
} from '../repositories/public-job-version.include';

type PublicJob = Prisma.JobGetPayload<{
  include: typeof publicJobCompanyInclude;
}>;
type PublicJobVersion = Prisma.JobVersionGetPayload<{
  include: typeof publicJobVersionInclude;
}>;

export type PublicBenefitTagKind = 'WELFARE' | 'ALLOWANCE' | 'SUPPORT';

export interface PublicJobResponse {
  id: string;
  slug: string;
  status: string;
  firstPublishedAt: Date | null;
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
    applicationDeadline: Date | null;
    publishedAt: Date | null;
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
    categories: Array<{ id: string; name: string; path: string[] }>;
    industries: Array<{ id: string; name: string }>;
    benefitTags: Array<{ name: string; kind: PublicBenefitTagKind }>;
  };
}

export function toPublicJobResponse(
  job: PublicJob,
  version: PublicJobVersion,
): PublicJobResponse {
  return {
    id: job.publicId,
    slug: job.slug,
    status: job.status,
    firstPublishedAt: job.firstPublishedAt,
    company: {
      id: job.company.publicId,
      name: job.company.name,
      slug: job.company.slug,
      description: job.company.description,
      websiteUrl: job.company.websiteUrl,
      headquartersAddress: job.company.headquartersAddress,
      logoUrl: buildCompanyLogoUrl(job.company),
    },
    version: {
      id: version.publicId,
      versionNo: version.versionNo,
      title: version.title,
      summary: version.summary,
      description: version.description,
      responsibilities: version.responsibilities,
      requirements: version.requirements,
      benefits: version.benefits,
      softSkills: version.softSkills,
      employmentType: version.employmentType,
      workplaceType: version.workplaceType,
      experienceMinMonths: version.experienceMinMonths,
      experienceMaxMonths: version.experienceMaxMonths,
      educationMinDegree: version.educationMinDegree,
      salaryMin: version.salaryMin?.toString() ?? null,
      salaryMax: version.salaryMax?.toString() ?? null,
      salaryCurrency: version.salaryCurrency,
      applicationDeadline: version.applicationDeadline,
      publishedAt: version.publishedAt,
      seniorityLevel: version.seniorityLevel,
      seniorityLabel: version.seniorityLabel,
      openings: version.openings,
      genderRequirement: version.genderRequirement,
      ageMin: version.ageMin,
      ageMax: version.ageMax,
      requirementTags: version.requirementTags,
      salaryNegotiable: version.salaryNegotiable,
      salaryPeriod: version.salaryPeriod,
      salaryBasis: version.salaryBasis,
      workingTime: version.workingTime,
      howToApply: version.howToApply,
      managementExperienceMonths: version.managementExperienceMonths,
      locations: version.locations.map((item) => ({
        displayName: item.displayName,
        city: item.city,
        region: item.region,
        countryCode: item.countryCode,
        streetAddress: item.streetAddress,
        ward: item.ward,
        postalCode: item.postalCode,
        addressText: item.addressText,
      })),
      skills: version.skills.map((item) => ({
        skillId: item.skill.publicId,
        name: item.skill.name,
        importance: item.importance,
        isRequired: item.isRequired,
        weight: item.weight.toString(),
        minExperienceMonths: item.minExperienceMonths,
      })),
      categories: version.categories.map((item) => {
        const levels = [
          item.level1Category,
          item.level2Category,
          item.level3Category,
        ].filter((level) => level !== null);
        const deepest = levels[levels.length - 1];
        return {
          id: deepest.publicId,
          name: deepest.name,
          path: levels.map((level) => level.name),
        };
      }),
      industries: version.industries.map((item) => ({
        id: item.industry.publicId,
        name: item.industry.name,
      })),
      benefitTags: version.benefitTags.map((item) => ({
        name: item.benefitTag.name,
        kind: item.kind as PublicBenefitTagKind,
      })),
    },
  };
}
