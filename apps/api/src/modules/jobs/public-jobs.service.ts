import { Injectable, NotFoundException } from '@nestjs/common';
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
}
