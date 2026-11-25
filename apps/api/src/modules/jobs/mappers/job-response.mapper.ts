import type { Job, JobVersion, Prisma } from '../../../generated/prisma/client';
import { joinLines } from '../../../common/utils/lines';
import {
  type jobVersionLocationInclude,
  toLocationId,
} from '../repositories/job-version-location.include';

type JobVersionWithSkills = Prisma.JobVersionGetPayload<{
  include: {
    locations: { include: typeof jobVersionLocationInclude };
    skills: {
      include: { skill: true };
    };
  };
}>;

export function toJobResponse(
  job: Job,
  currentPublishedVersionPublicId: string | null = null,
) {
  return {
    id: job.publicId,
    slug: job.slug,
    status: job.status,
    currentPublishedVersionId: currentPublishedVersionPublicId,
    firstPublishedAt: job.firstPublishedAt,
    closedAt: job.closedAt,
    createdAt: job.createdAt,
    updatedAt: job.updatedAt,
  };
}

export function toJobVersionResponse(version: JobVersion | null) {
  if (!version) return null;

  return {
    id: version.publicId,
    versionNo: version.versionNo,
    versionStatus: version.versionStatus,
    title: version.title,
    summary: version.summary,
    description: version.description,
    responsibilities: version.responsibilities,
    requirements: joinLines(version.requirements),
    benefits: joinLines(version.benefits),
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
    createdAt: version.createdAt,
  };
}

export function toJobVersionWithSkillsResponse(
  version: JobVersionWithSkills | null,
) {
  if (!version) return null;

  return {
    ...toJobVersionResponse(version),
    locations: version.locations.map((item) => ({
      publicId: item.publicId,
      locationId: toLocationId(item),
      displayName: item.displayName,
      addressText: item.addressText,
      city: item.city,
      region: item.region,
      countryCode: item.countryCode,
      ordinal: item.ordinal,
    })),
    skills: version.skills.map((item) => ({
      publicId: item.publicId,
      skillId: item.skill.publicId,
      name: item.skill.name,
      importance: item.importance,
      isRequired: item.isRequired,
      weight: item.weight.toString(),
      minExperienceMonths: item.minExperienceMonths,
    })),
  };
}
