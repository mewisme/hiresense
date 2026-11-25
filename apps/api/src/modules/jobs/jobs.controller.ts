import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { joinLines } from '../../common/utils/lines';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CreateJobDto } from './dto/create-job.dto';
import { ManagedJobsQueryDto } from './dto/managed-jobs-query.dto';
import { UpdateJobDto } from './dto/update-job.dto';
import {
  toJobResponse,
  toJobVersionResponse,
  toJobVersionWithSkillsResponse,
} from './mappers/job-response.mapper';
import { JobsService } from './jobs.service';
import { toLocationId } from './repositories/job-version-location.include';

@Controller('companies/:companyId/jobs')
@Auth('RECRUITER')
export class JobsController {
  constructor(private readonly jobsService: JobsService) {}

  @Post()
  async create(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Body() dto: CreateJobDto,
  ) {
    const result = await this.jobsService.create(companyId, user, dto);

    return {
      id: result.job.publicId,
      companyId,
      slug: result.job.slug,
      status: result.job.status,
      currentPublishedVersionId: null,
      version: {
        id: result.version.publicId,
        versionNo: result.version.versionNo,
        versionStatus: result.version.versionStatus,
        title: result.version.title,
        summary: result.version.summary,
        description: result.version.description,
        responsibilities: result.version.responsibilities,
        requirements: joinLines(result.version.requirements),
        benefits: joinLines(result.version.benefits),
        softSkills: result.version.softSkills,
        employmentType: result.version.employmentType,
        workplaceType: result.version.workplaceType,
        experienceMinMonths: result.version.experienceMinMonths,
        experienceMaxMonths: result.version.experienceMaxMonths,
        educationMinDegree: result.version.educationMinDegree,
        salaryMin: result.version.salaryMin?.toString() ?? null,
        salaryMax: result.version.salaryMax?.toString() ?? null,
        salaryCurrency: result.version.salaryCurrency,
        applicationDeadline: result.version.applicationDeadline,
        createdAt: result.version.createdAt,
      },
      locations: result.locations.map((item) => ({
        publicId: item.publicId,
        locationId: toLocationId(item),
        displayName: item.displayName,
        addressText: item.addressText,
        city: item.city,
        region: item.region,
        countryCode: item.countryCode,
        ordinal: item.ordinal,
      })),
      skills: result.skills.map((item) => ({
        skillId: item.skill.publicId,
        name: item.skill.name,
        importance: item.importance,
        isRequired: item.isRequired,
        weight: item.weight.toString(),
        minExperienceMonths: item.minExperienceMonths,
      })),
      createdAt: result.job.createdAt,
      updatedAt: result.job.updatedAt,
    };
  }

  @Patch(':jobId')
  async update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
    @Body() dto: UpdateJobDto,
  ) {
    const result = await this.jobsService.update(companyId, jobId, user, dto);

    return {
      id: result.job.publicId,
      companyId,
      slug: result.job.slug,
      status: result.job.status,
      currentPublishedVersionId: null,
      createdNewVersion: result.createdNewVersion,
      version: {
        id: result.version.publicId,
        versionNo: result.version.versionNo,
        versionStatus: result.version.versionStatus,
        title: result.version.title,
        summary: result.version.summary,
        description: result.version.description,
        responsibilities: result.version.responsibilities,
        requirements: joinLines(result.version.requirements),
        benefits: joinLines(result.version.benefits),
        softSkills: result.version.softSkills,
        employmentType: result.version.employmentType,
        workplaceType: result.version.workplaceType,
        experienceMinMonths: result.version.experienceMinMonths,
        experienceMaxMonths: result.version.experienceMaxMonths,
        educationMinDegree: result.version.educationMinDegree,
        salaryMin: result.version.salaryMin?.toString() ?? null,
        salaryMax: result.version.salaryMax?.toString() ?? null,
        salaryCurrency: result.version.salaryCurrency,
        applicationDeadline: result.version.applicationDeadline,
        createdAt: result.version.createdAt,
      },
      locations: result.version.locations.map((item) => ({
        publicId: item.publicId,
        locationId: toLocationId(item),
        displayName: item.displayName,
        addressText: item.addressText,
        city: item.city,
        region: item.region,
        countryCode: item.countryCode,
        ordinal: item.ordinal,
      })),
      skills: result.version.skills.map((item) => ({
        skillId: item.skill.publicId,
        name: item.skill.name,
        importance: item.importance,
        isRequired: item.isRequired,
        weight: item.weight.toString(),
        minExperienceMonths: item.minExperienceMonths,
      })),
    };
  }

  @Post(':jobId/publish')
  async publish(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    const result = await this.jobsService.publish(companyId, jobId, user);

    return {
      id: result.job.publicId,
      status: result.job.status,
      currentPublishedVersionId: result.version.publicId,
      firstPublishedAt: result.job.firstPublishedAt,
      closedAt: result.job.closedAt,
      version: {
        id: result.version.publicId,
        versionNo: result.version.versionNo,
        versionStatus: result.version.versionStatus,
        publishedAt: result.version.publishedAt,
        title: result.version.title,
        description: result.version.description,
        requirements: joinLines(result.version.requirements),
        applicationDeadline: result.version.applicationDeadline,
      },
    };
  }

  @Post(':jobId/pause')
  async pause(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    const result = await this.jobsService.pause(companyId, jobId, user);
    return toJobResponse(result, result.currentPublishedVersionPublicId);
  }

  @Post(':jobId/close')
  async close(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    const result = await this.jobsService.close(companyId, jobId, user);
    return toJobResponse(result, result.currentPublishedVersionPublicId);
  }

  @Post(':jobId/reopen')
  async reopen(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    const result = await this.jobsService.reopen(companyId, jobId, user);
    return toJobResponse(result, result.currentPublishedVersionPublicId);
  }

  @Get()
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Query() query: ManagedJobsQueryDto,
  ) {
    const results = await this.jobsService.listManaged(companyId, user, query);
    return results.map((result) => ({
      ...toJobResponse(
        result.job,
        result.currentPublishedVersion?.publicId ?? null,
      ),
      currentDraftVersion: toJobVersionResponse(result.currentDraftVersion),
      currentPublishedVersion: toJobVersionResponse(
        result.currentPublishedVersion,
      ),
    }));
  }

  @Get(':jobId')
  async detail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    const result = await this.jobsService.getManagedDetail(
      companyId,
      jobId,
      user,
    );

    return {
      ...toJobResponse(
        result.job,
        result.currentPublishedVersion?.publicId ?? null,
      ),
      currentDraftVersion: toJobVersionWithSkillsResponse(
        result.currentDraftVersion,
      ),
      currentPublishedVersion: toJobVersionWithSkillsResponse(
        result.currentPublishedVersion,
      ),
      versions: result.versions.map(toJobVersionResponse),
    };
  }

  @Post(':jobId/archive')
  async archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    const result = await this.jobsService.archive(companyId, jobId, user);
    return toJobResponse(result, result.currentPublishedVersionPublicId);
  }

  @Delete(':jobId')
  async delete(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
  ) {
    return this.jobsService.delete(companyId, jobId, user);
  }
}
