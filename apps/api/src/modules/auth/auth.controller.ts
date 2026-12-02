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
import { ChangePasswordDto } from './dto/change-password.dto';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { RegisterDto } from './dto/register.dto';
import { ResendVerificationDto } from './dto/resend-verification.dto';
import { ResetPasswordDto } from './dto/reset-password.dto';
import { VerifyEmailDto } from './dto/verify-email.dto';
import { CurrentUser } from './decorators/current-user.decorator';
import { Auth } from './decorators/auth.decorator';
import type { AuthenticatedUser } from './types/authenticated-user.type';
import { RateLimitExpensiveOperation } from '../../common/decorators/rate-limit-expensive-operation.decorator';
import { LoginThrottledException } from './services/login-throttle.service';
import { getRefreshTokenFromRequest } from './utils/session-cookie.util';

/** Runs a credential check, advertising the wait when the throttle refuses it. */
async function withRetryAfter<T>(res: Response, run: () => Promise<T>) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof LoginThrottledException)
      res.setHeader('Retry-After', String(error.retryAfterSeconds));
    throw error;
  }
}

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

  @RateLimitExpensiveOperation()
  @Post('verify-email')
  @HttpCode(HttpStatus.OK)
  verifyEmail(@Body() dto: VerifyEmailDto) {
    return this.authService.verifyEmail(dto.token, dto.password);
  }

  @Post('resend-verification')
  @HttpCode(HttpStatus.OK)
  resendVerification(
    @Body() dto: ResendVerificationDto,
    @Ip() ipAddress: string,
  ) {
    return this.authService.resendVerification(dto.email, ipAddress);
  }

  /** Always answers `{ sent: true }`: the reply never reveals whether the email has an account. */
  @RateLimitExpensiveOperation()
  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  forgotPassword(@Body() dto: ForgotPasswordDto, @Ip() ipAddress: string) {
    return this.authService.forgotPassword(dto.email, ipAddress);
  }

  @RateLimitExpensiveOperation()
  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  resetPassword(@Body() dto: ResetPasswordDto) {
    return this.authService.resetPassword(dto.token, dto.password);
  }

  @RateLimitExpensiveOperation()
  @Post('change-password')
  @Auth()
  @HttpCode(HttpStatus.OK)
  changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: ChangePasswordDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    return withRetryAfter(res, () =>
      this.authService.changePassword(
        user,
        dto.currentPassword,
        dto.newPassword,
      ),
    );
  }

  @RateLimitExpensiveOperation()
  @Post('login')
  async login(
    @Body() dto: LoginDto,
    @Req() request: Request,
    @Ip() ipAddress: string,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AuthSessionResponse> {
    const result = await withRetryAfter(res, () =>
      this.authService.login(
        dto,
        {
          userAgent: request.headers['user-agent'],
          ipAddress,
        },
        res,
      ),
    );
    return { user: result.user, sessionId: result.sessionId };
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
    const result = await this.authService.refresh(refreshToken, res);
    return { user: result.user, sessionId: result.sessionId };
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
