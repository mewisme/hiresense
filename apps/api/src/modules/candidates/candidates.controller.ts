import { Body, Controller, Get, Patch, Post } from '@nestjs/common';

import { Auth } from '../auth/decorators/auth.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/types/authenticated-user.type';

import { CandidatesService } from './candidates.service';
import { CreateCandidateProfileDto } from './dto/create-candidate-profile.dto';
import { UpdateCandidateProfileDto } from './dto/update-candidate-profile.dto';

@Controller('candidates')
@Auth('CANDIDATE')
export class CandidatesController {
  constructor(private readonly candidatesService: CandidatesService) {}

  @Get('me')
  async getMyProfile(
    @CurrentUser()
    user: AuthenticatedUser,
  ) {
    return this.toResponse(
      await this.candidatesService.getMyProfile(user.id),
      user.publicId,
    );
  }

  @Post('me')
  async createMyProfile(
    @CurrentUser()
    user: AuthenticatedUser,

    @Body()
    dto: CreateCandidateProfileDto,
  ) {
    return this.toResponse(
      await this.candidatesService.createMyProfile(user.id, dto),
      user.publicId,
    );
  }

  @Patch('me')
  async updateMyProfile(
    @CurrentUser()
    user: AuthenticatedUser,

    @Body()
    dto: UpdateCandidateProfileDto,
  ) {
    return this.toResponse(
      await this.candidatesService.updateMyProfile(user.id, dto),
      user.publicId,
    );
  }

  private toResponse(
    profile: Awaited<ReturnType<CandidatesService['getMyProfile']>>,
    userPublicId: string,
  ) {
    const { id: _id, publicId, userId: _userId, ...rest } = profile;
    return { id: publicId, userId: userPublicId, ...rest };
  }
}
