import { Controller, Get, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { JobIntelligenceService } from './job-intelligence.service';

@Controller(
  'companies/:companyId/jobs/:jobId/versions/:versionId/intelligence-runs',
)
@Auth('RECRUITER')
export class JobIntelligenceController {
  constructor(
    private readonly jobIntelligenceService: JobIntelligenceService,
  ) {}

  @Post()
  async analyze(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ) {
    const result = await this.jobIntelligenceService.analyze(
      companyId,
      jobId,
      versionId,
      user.id,
    );
    return {
      ...this.toResponse(result.run),
      reused: result.reused,
      stale: false,
    };
  }

  @Post('rerun')
  async rerun(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ) {
    const result = await this.jobIntelligenceService.analyze(
      companyId,
      jobId,
      versionId,
      user.id,
      { force: true },
    );
    return {
      ...this.toResponse(result.run),
      reused: result.reused,
      stale: false,
    };
  }

  @Get('latest')
  async latest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('companyId', ParseUUIDPipe) companyId: string,
    @Param('jobId', ParseUUIDPipe) jobId: string,
    @Param('versionId', ParseUUIDPipe) versionId: string,
  ) {
    const result = await this.jobIntelligenceService.latest(
      companyId,
      jobId,
      versionId,
      user.id,
    );
    return {
      run: result
        ? { ...this.toResponse(result.run), stale: result.stale }
        : null,
    };
  }

  private toResponse(run: {
    id: string;
    jobVersionId: string;
    status: string;
    sourceHash: string;
    dictionaryHash: string;
    rawOutput: unknown;
    detectedLanguage: string | null;
    warnings: unknown;
    startedAt: Date | null;
    completedAt: Date | null;
    errorCode: string | null;
    errorMessage: string | null;
    createdAt: Date;
    pipelineVersion: { code: string; semanticVersion: string };
  }) {
    return {
      id: run.id,
      jobVersionId: run.jobVersionId,
      status: run.status,
      pipeline: {
        code: run.pipelineVersion.code,
        semanticVersion: run.pipelineVersion.semanticVersion,
      },
      sourceHash: run.sourceHash,
      dictionaryHash: run.dictionaryHash,
      output: run.rawOutput,
      detectedLanguage: run.detectedLanguage,
      warnings: run.warnings,
      startedAt: run.startedAt,
      completedAt: run.completedAt,
      errorCode: run.errorCode,
      errorMessage: run.errorMessage,
      createdAt: run.createdAt,
    };
  }
}
