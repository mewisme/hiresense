import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Ip,
  Post,
  Req,
  Res,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Request, Response } from 'express';

import { AuthService } from './auth.service';
import type { AuthSessionResponse } from './dto/auth-response.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResendVerificationDto } from './dto/resend-verification.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { CurrentUser } from './decorators/current-user.decorator';
import { Auth } from './decorators/auth.decorator';
import type { AuthenticatedUser } from './types/authenticated-user.type';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { getRefreshTokenFromRequest } from './utils/session-cookie.util';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly configService: ConfigService,
  ) {}

  @Get('dev-accounts')
  getDevAccounts() {
    if (this.configService.getOrThrow<boolean>('app.disableDevEndpoints')) {
      throw new UnauthorizedException();
    }
    return [
      {
        email: 'candidate@hiresense.life',
        role: 'CANDIDATE',
        password: 'Password123!',
      },
      {
        email: 'recruiter@hiresense.life',
        role: 'RECRUITER',
        password: 'Password123!',
      },
      {
        email: 'admin@hiresense.life',
        role: 'ADMIN',
        password: 'Password123!',
      },
    ];
  }

  @RateLimitExpensiveOperation()
  @Post('register')
  register(
    @Body() dto: RegisterDto,
    @Ip() ipAddress: string,
  ): Promise<{
    email: string;
    verificationRequired: true;
    emailSent: boolean;
    verificationWatch?: { capability: string; expiresAt: string };
  }> {
    return this.authService.register(dto, { ipAddress });
  }

  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto.token);
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  resendVerification(
    @Body() dto: ResendVerificationDto,
    @Ip() ipAddress: string,
  ) {
    return this.authService.resendVerification(dto.email, ipAddress);
  }

  @RateLimitExpensiveOperation()
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Ip() ipAddress: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSessionResponse> {
    const result = await this.authService.login(
      dto,
      {
        userAgent: request.headers['user-agent'],
        ipAddress,
      },
      res,
    );
    return { user: result.user };
  }

  @RateLimitExpensiveOperation()
  @Post('refresh')
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSessionResponse> {
    const refreshToken = getRefreshTokenFromRequest(request);
    if (!refreshToken) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    const result = await this.authService.refresh({ refreshToken }, res);
    return { user: result.user };
  }

  @Get('me')
  @Auth()
  me(
    @CurrentUser()
    user: AuthenticatedUser,
  ) {
    return this.authService.me(user);
  }

  @Post('logout')
  @Auth()
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @CurrentUser()
    user: AuthenticatedUser,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.authService.logout(user, res);
  }
}
