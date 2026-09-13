import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PublicJobsQueryDto } from './dto/public-jobs-query.dto';
import { JobVersionsRepository } from './repositories/job-versions.repository';
import { JobsRepository } from './repositories/jobs.repository';

@Injectable()
export class PublicJobsService {
  constructor(
    private readonly jobsRepository: JobsRepository,
    private readonly jobVersionsRepository: JobVersionsRepository,
  ) {}

  async list(query: PublicJobsQueryDto) {
    if (
      query.experienceMinMonths !== undefined &&
      query.experienceMaxMonths !== undefined &&
      query.experienceMinMonths > query.experienceMaxMonths
    )
      throw new BadRequestException(
        'experienceMinMonths must be less than or equal to experienceMaxMonths',
      );
    if (query.salaryMin !== undefined && !query.salaryCurrency)
      throw new BadRequestException(
        'salaryCurrency is required when salaryMin is provided',
      );
    const page = query.page;
    const limit = query.limit;
    const skip = (page - 1) * limit;
    const versionQuery = {
      q: query.q,
      companyId: query.companyId,
      industryId: query.industryId,
      location: query.location,
      employmentType: query.employmentType,
      workplaceType: query.workplaceType,
      skillId: query.skillId,
      experienceMinMonths: query.experienceMinMonths,
      experienceMaxMonths: query.experienceMaxMonths,
      salaryCurrency: query.salaryCurrency,
      salaryMin: query.salaryMin,
      sort: query.sort,
      now: new Date(),
      skip,
      take: limit,
    };

    const [versions, total] = await Promise.all([
      this.jobVersionsRepository.findPublicCurrentVersions(versionQuery),
      this.jobVersionsRepository.countPublicCurrentVersions(versionQuery),
    ]);

    return {
      items: versions.map((version) => ({ job: version.job, version })),
      pagination: {
        page,
        limit,
        total,
        totalPages: total === 0 ? 0 : Math.ceil(total / limit),
      },
    };
  }

  async getDetail(jobId: string) {
    const job = await this.jobsRepository.findPublicPublishedByPublicId(jobId);
    if (!job || !job.currentPublishedVersionId)
      throw new NotFoundException('Job not found');

    const version =
      await this.jobVersionsRepository.findPublishedByJobAndIdWithSkills(
        job.id,
        job.currentPublishedVersionId,
        new Date(),
      );
    if (!version) throw new NotFoundException('Job not found');

    return { job, version };
  }

  async getRelated(jobId: string, limit = 8) {
    const source = await this.getDetail(jobId);
    const skillIds = source.version.skills.map((item) => item.skillId);
    const industryIds = source.job.company.industries.map(
      (item) => item.industryId,
    );
    const locationTerms = [
      ...new Set(
        source.version.locations
          .flatMap((item) => [item.city, item.region])
          .filter((value): value is string => !!value?.trim())
          .map((value) => value.trim()),
      ),
    ];
    const candidates =
      await this.jobVersionsRepository.findRelatedPublicCurrentVersions({
        excludeJobId: source.job.id,
        skillIds,
        industryIds,
        locationTerms,
        workplaceType: source.version.workplaceType,
        now: new Date(),
        take: Math.min(Math.max(limit * 12, 24), 100),
      });
    const sourceSkills = new Set(skillIds.map(String));
    const sourceIndustries = new Set(industryIds.map(String));
    const sourceLocations = new Set(
      locationTerms.map((item) => item.toLocaleLowerCase('en-US')),
    );
    return candidates
      .map((version) => {
        const skillOverlap = version.skills.filter((item) =>
          sourceSkills.has(String(item.skillId)),
        ).length;
        const industryOverlap = version.job.company.industries.some((item) =>
          sourceIndustries.has(String(item.industryId)),
        )
          ? 1
          : 0;
        const workplaceMatch =
          source.version.workplaceType &&
          version.workplaceType === source.version.workplaceType
            ? 1
            : 0;
        const locationMatch = version.locations.some((item) =>
          [item.city, item.region].some(
            (value) =>
              value &&
              sourceLocations.has(value.trim().toLocaleLowerCase('en-US')),
          ),
        )
          ? 1
          : 0;
        return {
          job: version.job,
          version,
          score:
            skillOverlap * 4 +
            industryOverlap * 3 +
            workplaceMatch * 2 +
            locationMatch * 2,
        };
      })
      .sort(
        (a, b) =>
          b.score - a.score ||
          (b.version.publishedAt?.getTime() ?? 0) -
            (a.version.publishedAt?.getTime() ?? 0) ||
          Number(b.version.id - a.version.id),
      )
      .slice(0, Math.min(Math.max(limit, 1), 20));
  }
}
