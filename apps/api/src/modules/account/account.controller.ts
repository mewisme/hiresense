import {
  BadRequestException,
  Controller,
  Get,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';
import { AccountService } from './account.service';

const AVATAR_MAX_BYTES = 10 * 1024 * 1024;

@Controller('account')
@Auth()
export class AccountController {
  constructor(private readonly accountService: AccountService) {}

  @Get('me')
  me(@CurrentUser() user: AuthenticatedUser) {
    return this.accountService.get(user.id);
  }

  @Post('avatar')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: AVATAR_MAX_BYTES, files: 1 },
    }),
  )
  uploadAvatar(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file?: Express.Multer.File,
  ) {
    if (!file) throw new BadRequestException('Avatar file is required');
    return this.accountService.uploadAvatar(user.id, file);
  }

  @Post('recruiter-request')
  @Auth('CANDIDATE')
  requestRecruiter(@CurrentUser() user: AuthenticatedUser) {
    return this.accountService.requestRecruiter(user.id);
  }
}
