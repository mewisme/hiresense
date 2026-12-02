import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Res,
  StreamableFile,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { Auth } from '../auth/decorators/auth.decorator';
import { Roles } from '../auth/decorators/roles.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { AccountService } from './account.service';
import { RequestRecruiterAccessDto } from './dto/request-recruiter-access.dto';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import {
  createMultipartLimits,
  MultipartBodySizeGuard,
} from '../../common/multipart-admission';

@Controller('account')
@Auth()
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.accountService.get(user.id);
  }

  @Get('avatar')
  async openAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @Res({ passthrough: true }) response: Response,
  ): Promise<StreamableFile> {
    const result = await this.accountService.openAvatar(user.id);
    response.setHeader('Content-Disposition', 'inline');
    response.setHeader('Cache-Control', 'private, no-store');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    return new StreamableFile(result.stream, {
      type: result.contentType,
      length: result.sizeBytes ? Number(result.sizeBytes) : undefined,
    });
  }

  @Post('avatar')
  @RateLimitExpensiveOperation()
  @UseGuards(MultipartBodySizeGuard)
  @UseInterceptors(
    FileInterceptor('file', { limits: createMultipartLimits({ fields: 0 }) }),
  )
  uploadAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Avatar file is required');
    return this.accountService.uploadAvatar(user.id, file);
  }

  @Post('recruiter-request')
  @Roles('CANDIDATE')
  requestRecruiter(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: RequestRecruiterAccessDto,
  ) {
    return this.accountService.requestRecruiter(user.id, dto);
  }
}
