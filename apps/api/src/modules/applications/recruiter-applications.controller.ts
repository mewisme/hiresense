import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Res,
  StreamableFile,
} from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import type { Response } from 'express';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import type { CompanyActor } from '../companies/company-access.service';
import {
  createAttachmentDisposition,
  createInlineDisposition,
} from '../resumes/utils/content-disposition.util';
import { ApplicationsService } from './applications.service';
import { RecruiterResumeAnalysisService } from './recruiter-resume-analysis.service';
import { ChangeApplicationStageDto } from './dto/change-application-stage.dto';
import { toApplicationResponse } from './mappers/application-response.mapper';
import { toRecruiterApplicationDetailResponse } from './mappers/recruiter-application-response.mapper';

@Controller('companies/:companyId')
@Auth('RECRUITER')
export class RecruiterApplicationsController {
  constructor(
    private readonly applicationsService: ApplicationsService,
    private readonly recruiterResumeAnalysisService: RecruiterResumeAnalysisService,
  ) {}

  @Get('recruitment-stages')
  async listStages(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
  ) {
    return this.applicationsService.listStagesForRecruiter(companyId, user);
  }

  @Post('applications/:applicationId/view')
  @HttpCode(HttpStatus.OK)
  markViewed(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    return this.applicationsService.markViewed(companyId, applicationId, user);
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
      user,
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
      user,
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

  @Get('applications/:applicationId/resume/profile')
  async getResumeProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Pragma', 'no-cache');
    return this.applicationsService.getRecruiterResumeProfile(
      companyId,
      applicationId,
      user,
    );
  }

  @Get('applications/:applicationId/resume/analysis')
  getResumeAnalysis(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Res({ passthrough: true }) response: Response,
  ) {
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Pragma', 'no-cache');
    return this.recruiterResumeAnalysisService.getState(
      companyId,
      applicationId,
      user,
    );
  }

  @Post('applications/:applicationId/resume/analysis')
  @HttpCode(HttpStatus.OK)
  @RateLimitExpensiveOperation()
  requestResumeAnalysis(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    return this.recruiterResumeAnalysisService.request(
      companyId,
      applicationId,
      user,
    );
  }

  @Post('applications/:applicationId/resume/analysis/adopt-latest')
  @HttpCode(HttpStatus.OK)
  @RateLimitExpensiveOperation()
  adoptLatestResumeAnalysis(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
  ) {
    return this.recruiterResumeAnalysisService.adoptLatest(
      companyId,
      applicationId,
      user,
    );
  }

  @Get('applications/:applicationId/resume/preview')
  async previewResume(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.openRecruiterResumePreview(
      companyId,
      applicationId,
      user,
      response,
    );
  }

  @Post('applications/:applicationId/resume/preview')
  @HttpCode(HttpStatus.OK)
  async loadResumePreview(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParsePublicIdPipe) companyId: string,
    @Param('applicationId', ParsePublicIdPipe) applicationId: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    return this.openRecruiterResumePreview(
      companyId,
      applicationId,
      user,
      response,
    );
  }

  private async openRecruiterResumePreview(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
    response: Response,
  ): Promise<StreamableFile> {
    const result = await this.applicationsService.openRecruiterResume(
      companyId,
      applicationId,
      actor,
    );

    response.setHeader('Content-Disposition', createInlineDisposition());
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('X-Content-Type-Options', 'nosniff');

    return new StreamableFile(result.stream, {
      type: 'application/pdf',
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
      user,
      dto,
    );
    return toApplicationResponse(result.application, result.currentStage);
  }
}
