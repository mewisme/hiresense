import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Query,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import type { Response } from 'express';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { createAttachmentDisposition } from '../resumes/utils/content-disposition.util';
import { ApplicationsService } from './applications.service';
import { ChangeApplicationStageDto } from './dto/change-application-stage.dto';
import { RecruiterApplicationsQueryDto } from './dto/recruiter-applications-query.dto';
import { toApplicationResponse } from './mappers/application-response.mapper';
import {
  toRecruiterApplicationDetailResponse,
  toRecruiterApplicationListItemResponse,
} from './mappers/recruiter-application-response.mapper';

@Controller('companies/:companyId')
@Auth('RECRUITER')
export class RecruiterApplicationsController {
  constructor(private readonly applicationsService: ApplicationsService) {}

  @Get('recruitment-stages')
  async listStages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
  ) {
    return this.applicationsService.listStagesForRecruiter(companyId, user.id);
  }

  @Get('jobs/:jobId/applications')
  async list(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('jobId', ParsePublicIdPipe) jobId: string,
    @Query() query: RecruiterApplicationsQueryDto,
  ) {
    const result = await this.applicationsService.listForRecruiter(
      companyId,
      jobId,
      user.id,
      query,
    );
    return {
      items: result.items.map(toRecruiterApplicationListItemResponse),
      jobVersions: result.jobVersions.map((version) => ({
        id: version.publicId,
        versionNo: version.versionNo,
        versionStatus: version.versionStatus,
        title: version.title,
        publishedAt: version.publishedAt,
      })),
      ranking: result.ranking,
      pagination: result.pagination,
    };
  }

  @Get('applications/:applicationId')
  async getDetail(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    const result = await this.applicationsService.getForRecruiter(
      companyId,
      applicationId,
      user.id,
    );
    return toRecruiterApplicationDetailResponse(
      result.application,
      result.history,
    );
  }

  @Get('applications/:applicationId/resume')
  async downloadResume(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const result = await this.applicationsService.openRecruiterResume(
      companyId,
      applicationId,
      user.id,
    );

    response.setHeader(
      'Content-Disposition',
      createAttachmentDisposition(result.fileObject.originalFilename),
    );
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    return new StreamableFile(result.stream, {
      type: result.contentType,
      length: result.sizeBytes ? Number(result.sizeBytes) : undefined,
    });
  }

  @Patch('applications/:applicationId/stage')
  async changeStage(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Body() dto: ChangeApplicationStageDto,
  ) {
    const result = await this.applicationsService.changeStage(
      companyId,
      applicationId,
      user.id,
      dto,
    );
    return toApplicationResponse(result.application, result.currentStage);
  }
}
