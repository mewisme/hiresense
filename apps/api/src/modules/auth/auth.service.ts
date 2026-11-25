import {
  BadRequestException,
  ConflictException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';

import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { EmailService } from '../../infrastructure/email/email.service';
import { renderVerificationEmail } from '../../infrastructure/email/email-renderer';
import { UsersService, type UserWithRoles } from '../users/users.service';

import type { AuthResponse } from './dto/auth-response.dto';
import type { LoginDto } from './dto/login.dto';
import type { RegisterDto } from './dto/register.dto';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { VerificationWaitService } from './services/verification-wait.service';
import { AuthSessionsRepository } from './repositories/auth-sessions.repository';
import { AuthTokensRepository } from './repositories/auth-tokens.repository';
import { EmailVerificationRateLimitService } from './services/email-verification-rate-limit.service';
import { PasswordService } from './services/password.service';
import { TokenService } from './services/token.service';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { AuthenticatedUser } from './types/authenticated-user.type';
import type { VerificationWatchGrant } from './services/verification-wait.service';
import {
  clearSessionCookies,
  setSessionCookies,
} from './utils/session-cookie.util';

const EMAIL_VERIFICATION_TOKEN_TYPE = 'EMAIL_VERIFICATION';

export interface RequestMetadata {
  userAgent?: string;
  ipAddress?: string;
  deviceName?: string;
}

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly usersService: UsersService,
    private readonly sessionsRepository: AuthSessionsRepository,
    private readonly authTokensRepository: AuthTokensRepository,
    private readonly passwordService: PasswordService,
    private readonly tokenService: TokenService,
    private readonly emailService: EmailService,
    private readonly emailVerificationRateLimitService: EmailVerificationRateLimitService,
    private readonly configService: ConfigService,
    private readonly verificationWait: VerificationWaitService,
    private readonly realtime: DomainRealtimePublisher,
  ) {}

  async register(
    dto: RegisterDto,
    metadata: Pick<RequestMetadata, 'ipAddress'> = {},
  ): Promise<{
    email: string;
    verificationRequired: true;
    emailSent: boolean;
    verificationWatch?: VerificationWatchGrant;
  }> {
    const existingUser = await this.usersService.findByEmail(dto.email);

    if (existingUser) {
      throw new ConflictException('Email is already registered');
    }

    const passwordHash = await this.passwordService.hash(dto.password);

    const created = await this.prisma.$transaction(async (tx) => {
      const user = await this.usersService.createIdentity(
        {
          email: dto.email,
          passwordHash,
          roleCode: 'CANDIDATE',
          status: 'PENDING_VERIFICATION',
        },
        tx,
      );
      const verification = await this.createEmailVerificationToken(user.id, tx);
      return { user, verification };
    });
    let emailSent = await this.emailVerificationRateLimitService.allow(
      created.user.email,
      metadata.ipAddress,
    );
    if (emailSent) {
      try {
        await this.sendVerificationEmail(
          created.user,
          created.verification.rawToken,
          created.verification.tokenHash,
        );
      } catch {
        emailSent = false;
      }
    }
    const verificationWatch = await this.verificationWait.issue(
      created.user.publicId,
    );
    return {
      email: created.user.email,
      verificationRequired: true,
      emailSent,
      ...(verificationWatch ? { verificationWatch } : {}),
    };
  }

  async login(
    dto: LoginDto,
    metadata: RequestMetadata,
    res?: Response,
  ): Promise<AuthResponse> {
    const user = await this.usersService.findByEmail(dto.email);

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    // The password is verified first so account state is never revealed to a
    // caller who does not hold valid credentials.
    const passwordValid = await this.passwordService.verify(
      user.passwordHash,
      dto.password,
    );

    if (!passwordValid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status === 'PENDING_VERIFICATION') {
      const verificationWatch = await this.verificationWait.issue(
        user.publicId,
      );
      throw new UnauthorizedException({
        statusCode: 401,
        error: 'Unauthorized',
        message: 'Verify your email before signing in',
        code: 'EMAIL_NOT_VERIFIED',
        ...(verificationWatch ? { verificationWatch } : {}),
      });
    }

    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Account is not active');
    }

    const response = await this.prisma.$transaction(async (tx) => {
      return this.createSessionAndResponse(user, metadata, tx);
    });
    if (res) setSessionCookies(res, response);
    return response;
  }

  async verifyEmail(token: string) {
    const now = new Date();
    const tokenHash = this.hashVerificationToken(token);
    const verifiedUserId = await this.prisma.$transaction(async (tx) => {
      const authToken = await this.authTokensRepository.findUsable(
        EMAIL_VERIFICATION_TOKEN_TYPE,
        tokenHash,
        now,
        tx,
      );
      if (!authToken) {
        const existing = await this.authTokensRepository.findByHash(
          EMAIL_VERIFICATION_TOKEN_TYPE,
          tokenHash,
          tx,
        );
        if (existing?.consumedAt && existing.user.emailVerifiedAt)
          return existing.userId;
        throw new BadRequestException(
          'Email verification token is invalid or expired',
        );
      }
      const consumed = await this.authTokensRepository.consume(
        authToken.id,
        now,
        tx,
      );
      if (consumed.count !== 1) {
        const existing = await this.authTokensRepository.findByHash(
          EMAIL_VERIFICATION_TOKEN_TYPE,
          tokenHash,
          tx,
        );
        if (existing?.consumedAt && existing.user.emailVerifiedAt)
          return existing.userId;
        throw new BadRequestException(
          'Email verification token has already been used',
        );
      }
      const verified = await this.usersService.markEmailVerified(
        authToken.userId,
        tx,
      );
      if (verified.count !== 1) {
        throw new BadRequestException(
          'Email verification token is invalid or expired',
        );
      }
      return authToken.userId;
    });
    const verifiedUser = await this.prisma.user.findUnique({
      where: { id: verifiedUserId },
      select: { publicId: true },
    });
    if (verifiedUser) await this.realtime.emailVerified(verifiedUser.publicId);
    return { verified: true as const };
  }

  async resendVerification(email: string, ipAddress?: string) {
    const user = await this.usersService.findByEmail(email);
    if (!user || user.status !== 'PENDING_VERIFICATION' || user.emailVerifiedAt)
      return { sent: true as const };
    if (
      !(await this.emailVerificationRateLimitService.allow(
        user.email,
        ipAddress,
      ))
    )
      return { sent: true as const };
    const verification = await this.prisma.$transaction((tx) =>
      this.createEmailVerificationToken(user.id, tx),
    );
    await this.sendVerificationEmail(
      user,
      verification.rawToken,
      verification.tokenHash,
    );
    return { sent: true as const };
  }

  async logout(user: AuthenticatedUser, res?: Response): Promise<void> {
    await this.sessionsRepository.revoke(user.sessionId, user.id);
    await this.realtime.sessionRevoked(user.sessionPublicId);
    if (res) clearSessionCookies(res);
  }

  async refresh(dto: RefreshTokenDto, res?: Response): Promise<AuthResponse> {
    const refreshToken = dto.refreshToken;
    if (!refreshToken) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }
    const payload = await this.tokenService.verifyRefreshToken(refreshToken);

    const session = await this.sessionsRepository.findByPublicIdWithUser(
      payload.sid,
    );

    const now = new Date();

    if (
      !session ||
      session.user.publicId !== payload.sub ||
      session.revokedAt !== null ||
      session.expiresAt <= now
    ) {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (session.user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Account is not active');
    }

    const validRefreshToken = this.tokenService.refreshTokenMatches(
      refreshToken,
      session.refreshTokenHash,
    );

    if (!validRefreshToken) {
      // A signed token for a still-valid session whose hash is no longer
      // current is a lost rotation race, not an invalid credential.
      throw this.refreshConflict();
    }

    const nextExpiresAt = this.tokenService.getRefreshExpiresAt(now);

    const tokens = await this.tokenService.issueTokenPair(
      session.user.publicId,
      session.publicId,
      nextExpiresAt,
    );

    const nextHash = this.tokenService.hashRefreshToken(tokens.refreshToken);

    const rotated = await this.sessionsRepository.rotateRefreshToken({
      sessionId: session.id,

      expectedCurrentHash: session.refreshTokenHash,

      nextHash,

      usedAt: now,

      expiresAt: nextExpiresAt,
    });

    if (!rotated) {
      throw this.refreshConflict();
    }

    const response = {
      ...tokens,
      tokenType: 'Bearer' as const,
      user: this.usersService.toPublicIdentity(session.user),
    };
    if (res) setSessionCookies(res, response);
    return response;
  }

  private refreshConflict(): ConflictException {
    return new ConflictException({
      code: 'AUTH_REFRESH_CONFLICT',
      message: 'Refresh token has already been used',
    });
  }

  async me(user: AuthenticatedUser) {
    return this.usersService.toPublicIdentity(
      await this.usersService.findById(user.id),
    );
  }

  private async createEmailVerificationToken(
    userId: bigint,
    tx: Prisma.TransactionClient,
  ) {
    const now = new Date();
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hashVerificationToken(rawToken);
    const ttlHours = this.configService.getOrThrow<number>(
      'email.verificationTtlHours',
    );
    await this.authTokensRepository.invalidate(
      userId,
      EMAIL_VERIFICATION_TOKEN_TYPE,
      now,
      tx,
    );
    await this.authTokensRepository.create(
      {
        userId,
        tokenType: EMAIL_VERIFICATION_TOKEN_TYPE,
        tokenHash,
        expiresAt: new Date(now.getTime() + ttlHours * 60 * 60 * 1000),
      },
      tx,
    );
    return { rawToken, tokenHash };
  }

  private hashVerificationToken(token: string) {
    return createHash('sha256').update(token).digest('hex');
  }

  private async sendVerificationEmail(
    user: UserWithRoles,
    rawToken: string,
    tokenHash: string,
  ) {
    const baseUrl = this.configService.getOrThrow<string>('email.publicWebUrl');
    const verifyUrl = new URL('/verify-email', baseUrl);
    verifyUrl.searchParams.set('token', rawToken);
    const rendered = await renderVerificationEmail({
      locale: user.notificationLocale === 'en' ? 'en' : 'vi',
      baseUrl,
      verificationUrl: verifyUrl.toString(),
      expiresInHours: this.configService.getOrThrow<number>(
        'email.verificationTtlHours',
      ),
    });
    await this.emailService.send({
      to: user.email,
      ...rendered,
      idempotencyKey: `email-verification/${user.publicId}/${tokenHash.slice(0, 16)}`,
    });
  }

  private async createSessionAndResponse(
    user: UserWithRoles,
    metadata: RequestMetadata,
    tx: Prisma.TransactionClient,
  ): Promise<AuthResponse> {
    const expiresAt = this.tokenService.getRefreshExpiresAt();

    const session = await this.sessionsRepository.create(
      {
        userId: user.id,

        expiresAt,

        userAgent: metadata.userAgent,

        ipAddress: metadata.ipAddress,

        deviceName: metadata.deviceName,
      },
      tx,
    );

    const tokens = await this.tokenService.issueTokenPair(
      user.publicId,
      session.publicId,
      session.expiresAt,
    );

    const refreshTokenHash = this.tokenService.hashRefreshToken(
      tokens.refreshToken,
    );

    await this.sessionsRepository.updateRefreshTokenHash(
      session.id,
      refreshTokenHash,
      tx,
    );

    return {
      ...tokens,

      tokenType: 'Bearer',

      user: this.usersService.toPublicIdentity(user),
    };
  }
}
