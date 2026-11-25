import {
  Controller,
  Get,
  Param,
  Query,
  Res,
  StreamableFile,
  UnauthorizedException,
} from '@nestjs/common';
import type { Response } from 'express';
import { ParsePublicIdPipe } from '../../common/pipes/parse-public-id.pipe';
import { TokenService } from '../auth/services/token.service';
import { createInlineDisposition } from './utils/content-disposition.util';
import { ResumesService } from './resumes.service';

@Controller('resumes')
export class ResumePreviewStreamController {
  constructor(
    private readonly tokenService: TokenService,
    private readonly resumesService: ResumesService,
  ) {}

  @Get(':resumeId/versions/:versionId/preview-stream')
  async streamPreview(
    @Param('resumeId', ParsePublicIdPipe) resumeId: string,
    @Param('versionId', ParsePublicIdPipe) versionId: string,
    @Query('token') token: string,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    if (!token) throw new UnauthorizedException('Preview token is required');
    const payload = await this.tokenService.verifyPreviewToken(token);
    if (payload.resumeId !== resumeId || payload.versionId !== versionId) {
      throw new UnauthorizedException('Preview token does not match document');
    }
    const result = await this.resumesService.openVersion(
      resumeId,
      versionId,
      BigInt(payload.candidateId),
    );
    response.setHeader('Content-Disposition', createInlineDisposition());
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('Pragma', 'no-cache');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('Accept-Ranges', 'bytes');
    return new StreamableFile(result.stream, {
      type: 'application/pdf',
      length: result.sizeBytes ? Number(result.sizeBytes) : undefined,
    });
  }
}
