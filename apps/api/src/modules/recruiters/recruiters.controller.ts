import { Body, Controller, Get, Patch, Post } from '@nestjs/common';

import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';

import { CreateRecruiterProfileDto } from './dto/create-recruiter-profile.dto';
import { UpdateRecruiterProfileDto } from './dto/update-recruiter-profile.dto';
import { RecruitersService } from './recruiters.service';

@Controller('recruiters')
@Auth('RECRUITER')
export class RecruitersController {
  constructor(private readonly recruitersService: RecruitersService) {}

  @Get('me')
  async getMyProfile(
    @CurrentUser()
    user: AuthenticatedUser,
  ) {
    return this.toResponse(
      await this.recruitersService.getMyProfile(user.id),
      user.publicId,
    );
  }

  @Post('me')
  async createMyProfile(
    @CurrentUser()
    user: AuthenticatedUser,

    @Body()
    dto: CreateRecruiterProfileDto,
  ) {
    return this.toResponse(
      await this.recruitersService.createMyProfile(user.id, dto),
      user.publicId,
    );
  }

  @Patch('me')
  async updateMyProfile(
    @CurrentUser()
    user: AuthenticatedUser,

    @Body()
    dto: UpdateRecruiterProfileDto,
  ) {
    return this.toResponse(
      await this.recruitersService.updateMyProfile(user.id, dto),
      user.publicId,
    );
  }

  private toResponse(
    profile: Awaited<ReturnType<RecruitersService['getMyProfile']>>,
    userPublicId: string,
  ) {
    const { id: _id, publicId, userId: _userId, ...rest } = profile;
    return { id: publicId, userId: userPublicId, ...rest };
  }
}
