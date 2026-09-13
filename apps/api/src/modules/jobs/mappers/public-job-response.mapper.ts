import type { Prisma } from '../../../generated/prisma/client';

type PublicJob = Prisma.JobGetPayload<{ include: { company: true } }>;
type PublicJobVersion = Prisma.JobVersionGetPayload<{
  include: {
    locations: true;
    skills: {
      include: { skill: true };
    };
  };
}>;

export function toPublicJobResponse(job: PublicJob, version: PublicJobVersion) {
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
      locations: version.locations.map((item) => ({
        displayName: item.displayName,
        city: item.city,
        region: item.region,
        countryCode: item.countryCode,
      })),
      skills: version.skills.map((item) => ({
        skillId: item.skill.publicId,
        name: item.skill.name,
        importance: item.importance,
        isRequired: item.isRequired,
        weight: item.weight.toString(),
        minExperienceMonths: item.minExperienceMonths,
      })),
    },
  };
}
