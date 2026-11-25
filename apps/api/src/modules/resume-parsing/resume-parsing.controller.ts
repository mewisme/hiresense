import {
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  Post,
  Put,
} from '@nestjs/common';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { CandidatesService } from '../candidates/candidates.service';
import { toResumeParseStatusResponse } from './mappers/resume-parse-response.mapper';
import { ResumeParsingService } from './resume-parsing.service';

@Controller('resumes')
@Auth('CANDIDATE')
export class ResumeParsingController {
  constructor(
    private readonly candidatesService: CandidatesService,
    private readonly resumeParsingService: ResumeParsingService,
  ) {}

  @Post(':resumeId/versions/:versionId/parse-runs')
  @RateLimitExpensiveOperation()
  async parse(
    @CurrentUser() user: AuthenticatedUser,
    @Param('resumeId', ParsePublicIdPipe) resumeId: string,
    @Param('versionId', ParsePublicIdPipe) versionId: string,
  ) {
    const candidate = await this.requireCandidate(user.id);
    const result = await this.resumeParsingService.parseForCandidate(
      resumeId,
      versionId,
      candidate.id,
    );
    return toResumeParseStatusResponse(result.parseRun, result.reused);
  }

  @Post(':resumeId/versions/:versionId/parse-runs/reparse')
  @RateLimitExpensiveOperation()
  async reparse(
    @CurrentUser() user: AuthenticatedUser,
    @Param('resumeId', ParsePublicIdPipe) resumeId: string,
    @Param('versionId', ParsePublicIdPipe) versionId: string,
  ) {
    const candidate = await this.requireCandidate(user.id);
    const result = await this.resumeParsingService.parseForCandidate(
      resumeId,
      versionId,
      candidate.id,
      { force: true },
    );
    return toResumeParseStatusResponse(result.parseRun, result.reused);
  }

  @Get(':resumeId/versions/:versionId/parse-runs/latest')
  async latest(
    @CurrentUser() user: AuthenticatedUser,
    @Param('resumeId', ParsePublicIdPipe) resumeId: string,
    @Param('versionId', ParsePublicIdPipe) versionId: string,
  ) {
    const candidate = await this.requireCandidate(user.id);
    const parseRun = await this.resumeParsingService.getLatestForCandidate(
      resumeId,
      versionId,
      candidate.id,
    );
    return parseRun ? toResumeParseStatusResponse(parseRun) : null;
  }

  @Get(':resumeId/versions/:versionId/profile')
  async profile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('resumeId', ParsePublicIdPipe) resumeId: string,
    @Param('versionId', ParsePublicIdPipe) versionId: string,
  ) {
    const candidate = await this.requireCandidate(user.id);
    return this.resumeParsingService.getProfileForCandidate(
      resumeId,
      versionId,
      candidate.id,
    );
  }

  @Put(':resumeId/versions/:versionId/profile/corrections')
  async correctProfile(
    @CurrentUser() user: AuthenticatedUser,
    @Param('resumeId', ParsePublicIdPipe) resumeId: string,
    @Param('versionId', ParsePublicIdPipe) versionId: string,
    @Body() body: unknown,
  ) {
    const candidate = await this.requireCandidate(user.id);
    return this.resumeParsingService.correctProfileForCandidate(
      resumeId,
      versionId,
      candidate.id,
      user.id,
      body,
    );
  }

  private async requireCandidate(userId: bigint) {
    const candidate = await this.candidatesService.findByUserId(userId);
    if (!candidate) throw new NotFoundException('Candidate profile not found');
    return candidate;
  }
}
