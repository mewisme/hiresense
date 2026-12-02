import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHash, randomBytes } from 'node:crypto';
import type { Response } from 'express';

import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { EmailService } from '../../infrastructure/email/email.service';
import {
  renderPasswordResetEmail,
  renderVerificationEmail,
} from '../../infrastructure/email/email-renderer';
import { UsersService, type UserWithRoles } from '../users/users.service';

import type {
  AuthResponse,
  AuthSessionResponse,
} from './dto/auth-response.dto';
import type { LoginDto } from './dto/login.dto';
import type { RegisterDto } from './dto/register.dto';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { VerificationWaitService } from './services/verification-wait.service';
import { AuthSessionsRepository } from './repositories/auth-sessions.repository';
import { AuthTokensRepository } from './repositories/auth-tokens.repository';
import { EmailVerificationRateLimitService } from './services/email-verification-rate-limit.service';
import { LoginThrottleService } from './services/login-throttle.service';
import { PasswordService } from './services/password.service';
import { TokenService } from './services/token.service';
import { AuthenticatedUser } from './types/authenticated-user.type';
import type { VerificationWatchGrant } from './services/verification-wait.service';
import {
  clearSessionCookies,
  setSessionCookies,
} from './utils/session-cookie.util';

const EMAIL_VERIFICATION_TOKEN_TYPE = 'EMAIL_VERIFICATION';
const PASSWORD_RESET_TOKEN_TYPE = 'PASSWORD_RESET';
const PASSWORD_RESET_TTL_MINUTES = 60;
/**
 * A rotated-out refresh token presented within this window of the rotation is
 * a lost multi-tab race (409, the client re-reads the session). Later, it is a
 * replay and the session is revoked.
 */
const REFRESH_REUSE_GRACE_MS = 60_000;

export interface RequestMetadata {
  userAgent?: string;
  ipAddress?: string;
  deviceName?: string;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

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
    private readonly loginThrottle: LoginThrottleService,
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
      // An account that never verified is not "taken": answer exactly like a
      // fresh registration (re-sending within the budgets) so the response does
      // not reveal it, and so its owner can recover from a lost email.
      if (
        existingUser.status === 'PENDING_VERIFICATION' &&
        !existingUser.emailVerifiedAt &&
        !existingUser.deletedAt
      ) {
        const emailSent = await this.reissueVerification(
          existingUser,
          metadata.ipAddress,
        );
        return {
          email: existingUser.email,
          verificationRequired: true,
          emailSent,
        };
      }
      throw new ConflictException('Email is already registered');
    }

    // No password exists before the email is verified: the NOT NULL column is
    // filled with the hash of a random secret that is never disclosed, and
    // verifyEmail replaces it with the password the owner chooses.
    const passwordHash = await this.passwordService.hash(
      randomBytes(32).toString('base64url'),
    );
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
    // Refused before any password work, keyed by the email whether or not the
    // account exists, so neither the refusal nor its timing reveals an account.
    const throttleKey = `login:${dto.email}`;
    await this.loginThrottle.assertNotLocked(throttleKey);
    const user = await this.usersService.findByEmail(dto.email);

    if (!user) {
      // Same Argon2 cost as a known account.
      await this.passwordService.verifyAgainstDummy(dto.password);
      await this.loginThrottle.recordFailure(throttleKey);
      throw new UnauthorizedException('Invalid email or password');
    }

    // The password is verified first so account state is never revealed to a
    // caller who does not hold valid credentials. A PENDING_VERIFICATION
    // account holds only a discarded random secret and can never get here.
    const passwordValid = await this.passwordService.verify(
      user.passwordHash,
      dto.password,
    );

    if (!passwordValid) {
      await this.loginThrottle.recordFailure(throttleKey);
      throw new UnauthorizedException('Invalid email or password');
    }

    if (user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Account is not active');
    }

    const response = await this.prisma.$transaction(async (tx) => {
      // The Argon2 check ran outside the transaction; re-read the identity
      // under its row lock so a concurrent disable, delete or password change
      // can never be followed by a freshly issued session.
      if (!(await this.usersService.lockById(user.id, tx)))
        throw new UnauthorizedException('Invalid email or password');
      const current = await this.usersService.findByIdInTransaction(
        user.id,
        tx,
      );
      if (
        !current ||
        current.deletedAt ||
        current.passwordHash !== user.passwordHash
      )
        throw new UnauthorizedException('Invalid email or password');
      if (current.status !== 'ACTIVE')
        throw new UnauthorizedException('Account is not active');
      await this.usersService.recordLogin(current.id, new Date(), tx);
      return this.createSessionAndResponse(current, metadata, tx);
    });
    await this.loginThrottle.reset(throttleKey);
    if (res) setSessionCookies(res, response);
    return response;
  }

  async verifyEmail(token: string, password: string) {
    const now = new Date();
    const tokenHash = this.hashVerificationToken(token);
    const invalid = () =>
      this.invalidToken('Email verification token is invalid or expired');
    const candidate = await this.authTokensRepository.findUsable(
      EMAIL_VERIFICATION_TOKEN_TYPE,
      tokenHash,
      now,
    );
    if (!candidate) throw invalid();
    const passwordHash = await this.passwordService.hash(password);
    const verifiedUserId = await this.prisma.$transaction(async (tx) => {
      // User row first, then the token: the same order resend/rotation uses.
      if (!(await this.usersService.lockById(candidate.userId, tx)))
        throw invalid();
      const authToken = await this.authTokensRepository.findUsable(
        EMAIL_VERIFICATION_TOKEN_TYPE,
        tokenHash,
        new Date(),
        tx,
      );
      if (!authToken || authToken.userId !== candidate.userId) throw invalid();
      const consumed = await this.authTokensRepository.consume(
        authToken.id,
        now,
        tx,
      );
      if (consumed.count !== 1) throw invalid();
      const activated = await this.usersService.activateVerified(
        authToken.userId,
        passwordHash,
        tx,
      );
      // Throwing rolls the token consumption back with the failed activation.
      if (activated.count !== 1) throw invalid();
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
    if (user) await this.reissueVerification(user, ipAddress);
    return { sent: true as const };
  }

  /**
   * Rotates the verification token and mails it. Only an unverified account
   * that is within its budgets spends anything: unknown, active or verified
   * addresses touch neither the per-email budget nor any token, so a stranger
   * cannot burn a victim's quota or invalidate their link.
   */
  private async reissueVerification(
    user: UserWithRoles,
    ipAddress?: string,
  ): Promise<boolean> {
    if (
      user.deletedAt ||
      user.status !== 'PENDING_VERIFICATION' ||
      user.emailVerifiedAt
    )
      return false;
    if (
      !(await this.emailVerificationRateLimitService.allow(
        user.email,
        ipAddress,
      ))
    )
      return false;
    const verification = await this.prisma.$transaction(async (tx) => {
      if (!(await this.usersService.lockById(user.id, tx))) return null;
      const current = await this.usersService.findByIdInTransaction(
        user.id,
        tx,
      );
      if (
        !current ||
        current.deletedAt ||
        current.status !== 'PENDING_VERIFICATION' ||
        current.emailVerifiedAt
      )
        return null;
      return this.createEmailVerificationToken(user.id, tx);
    });
    if (!verification) return false;
    try {
      await this.sendVerificationEmail(
        user,
        verification.rawToken,
        verification.tokenHash,
      );
    } catch {
      this.logger.warn('Verification email delivery failed');
      return false;
    }
    return true;
  }

  async forgotPassword(email: string, ipAddress?: string) {
    const user = await this.usersService.findByEmail(email);
    if (!user || user.deletedAt || user.status !== 'ACTIVE')
      return { sent: true as const };
    if (
      !(await this.emailVerificationRateLimitService.allow(
        user.email,
        ipAddress,
        'password-reset',
      ))
    )
      return { sent: true as const };
    const reset = await this.prisma.$transaction(async (tx) => {
      if (!(await this.usersService.lockById(user.id, tx))) return null;
      const current = await this.usersService.findByIdInTransaction(
        user.id,
        tx,
      );
      if (!current || current.deletedAt || current.status !== 'ACTIVE')
        return null;
      return this.createAuthToken(
        user.id,
        PASSWORD_RESET_TOKEN_TYPE,
        PASSWORD_RESET_TTL_MINUTES * 60 * 1000,
        tx,
      );
    });
    if (!reset) return { sent: true as const };
    try {
      await this.sendPasswordResetEmail(user, reset.rawToken, reset.tokenHash);
    } catch {
      // The answer must not differ between deliverable and failing accounts.
      this.logger.warn('Password reset email delivery failed');
    }
    return { sent: true as const };
  }

  async resetPassword(token: string, password: string) {
    const now = new Date();
    const tokenHash = this.hashVerificationToken(token);
    const invalid = () =>
      this.invalidToken('Password reset token is invalid or expired');
    const candidate = await this.authTokensRepository.findUsable(
      PASSWORD_RESET_TOKEN_TYPE,
      tokenHash,
      now,
    );
    if (!candidate) throw invalid();
    const passwordHash = await this.passwordService.hash(password);
    await this.prisma.$transaction(async (tx) => {
      // User row first, then the token: the order every identity transition uses.
      if (!(await this.usersService.lockById(candidate.userId, tx)))
        throw invalid();
      const authToken = await this.authTokensRepository.findUsable(
        PASSWORD_RESET_TOKEN_TYPE,
        tokenHash,
        new Date(),
        tx,
      );
      if (!authToken || authToken.userId !== candidate.userId) throw invalid();
      const consumed = await this.authTokensRepository.consume(
        authToken.id,
        now,
        tx,
      );
      if (consumed.count !== 1) throw invalid();
      // Throwing rolls the token consumption back with the refused change.
      const updated = await this.usersService.setPasswordForActive(
        authToken.userId,
        passwordHash,
        tx,
      );
      if (updated.count !== 1) throw invalid();
      await this.authTokensRepository.invalidate(
        authToken.userId,
        PASSWORD_RESET_TOKEN_TYPE,
        now,
        tx,
      );
      await this.sessionsRepository.revokeAllForUser(authToken.userId, tx);
    });
    // Closes every live connection of the user; their sessions are revoked.
    await this.realtime.userChanged(candidate.user.publicId, 'access');
    return { ok: true as const };
  }

  async changePassword(
    user: AuthenticatedUser,
    currentPassword: string,
    newPassword: string,
  ) {
    const throttleKey = `change-password:${user.publicId}`;
    await this.loginThrottle.assertNotLocked(throttleKey);
    const record = await this.usersService.findById(user.id);
    const wrongCurrent = () =>
      new BadRequestException({
        statusCode: 400,
        error: 'Bad Request',
        message: 'Current password is incorrect',
        code: 'AUTH_CURRENT_PASSWORD_INVALID',
      });
    if (
      !(await this.passwordService.verify(record.passwordHash, currentPassword))
    ) {
      await this.loginThrottle.recordFailure(throttleKey);
      throw wrongCurrent();
    }
    const passwordHash = await this.passwordService.hash(newPassword);
    const revokedSessionIds = await this.prisma.$transaction(async (tx) => {
      if (!(await this.usersService.lockById(user.id, tx)))
        throw new UnauthorizedException('Session is no longer active');
      const current = await this.usersService.findByIdInTransaction(
        user.id,
        tx,
      );
      if (!current || current.deletedAt || current.status !== 'ACTIVE')
        throw new UnauthorizedException('Session is no longer active');
      // The Argon2 check ran outside the lock: a concurrent change wins.
      if (current.passwordHash !== record.passwordHash) throw wrongCurrent();
      const updated = await this.usersService.setPasswordForActive(
        user.id,
        passwordHash,
        tx,
      );
      if (updated.count !== 1)
        throw new UnauthorizedException('Session is no longer active');
      return this.sessionsRepository.revokeAllForUser(
        user.id,
        tx,
        user.sessionId,
      );
    });
    await this.loginThrottle.reset(throttleKey);
    for (const sessionPublicId of revokedSessionIds)
      await this.realtime.sessionRevoked(sessionPublicId);
    return { ok: true as const };
  }

  async logout(user: AuthenticatedUser, res?: Response): Promise<void> {
    await this.sessionsRepository.revoke(user.sessionId, user.id);
    await this.realtime.sessionRevoked(user.sessionPublicId);
    if (res) clearSessionCookies(res);
  }

  async refresh(refreshToken: string, res?: Response): Promise<AuthResponse> {
    const payload = await this.tokenService.verifyRefreshToken(refreshToken);

    const session = await this.sessionsRepository.findByPublicIdWithUser(
      payload.sid,
    );

    const now = new Date();

    if (
      !session ||
      session.user.publicId !== payload.sub ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      this.tokenService.isSessionPastAbsoluteLifetime(session.createdAt, now)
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
      // Shortly after a rotation, a signed token for a still-valid session whose
      // hash is no longer current is a lost rotation race, not an invalid
      // credential. Long after it, the token was copied and replayed: revoke.
      if (
        session.lastUsedAt &&
        now.getTime() - session.lastUsedAt.getTime() > REFRESH_REUSE_GRACE_MS
      ) {
        if (await this.sessionsRepository.revoke(session.id, session.userId))
          await this.realtime.sessionRevoked(session.publicId);
        throw new UnauthorizedException('Invalid or expired refresh token');
      }
      throw this.refreshConflict();
    }

    const nextExpiresAt = this.tokenService.getSessionExpiresAt(
      session.createdAt,
      now,
    );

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
      sessionId: session.publicId,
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

  async me(user: AuthenticatedUser): Promise<AuthSessionResponse> {
    return {
      sessionId: user.sessionPublicId,
      user: this.usersService.toPublicIdentity(
        await this.usersService.findById(user.id),
      ),
    };
  }

  private createEmailVerificationToken(
    userId: bigint,
    tx: Prisma.TransactionClient,
  ) {
    const ttlHours = this.configService.getOrThrow<number>(
      'email.verificationTtlHours',
    );
    return this.createAuthToken(
      userId,
      EMAIL_VERIFICATION_TOKEN_TYPE,
      ttlHours * 60 * 60 * 1000,
      tx,
    );
  }

  /** Replaces every unused token of the type with one fresh single-use token. */
  private async createAuthToken(
    userId: bigint,
    tokenType: string,
    ttlMs: number,
    tx: Prisma.TransactionClient,
  ) {
    const now = new Date();
    const rawToken = randomBytes(32).toString('base64url');
    const tokenHash = this.hashVerificationToken(rawToken);
    await this.authTokensRepository.invalidate(userId, tokenType, now, tx);
    await this.authTokensRepository.create(
      {
        userId,
        tokenType,
        tokenHash,
        expiresAt: new Date(now.getTime() + ttlMs),
      },
      tx,
    );
    return { rawToken, tokenHash };
  }

  private invalidToken(message: string): BadRequestException {
    return new BadRequestException({
      statusCode: 400,
      error: 'Bad Request',
      message,
      code: 'AUTH_TOKEN_INVALID',
    });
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

  private async sendPasswordResetEmail(
    user: UserWithRoles,
    rawToken: string,
    tokenHash: string,
  ) {
    const baseUrl = this.configService.getOrThrow<string>('email.publicWebUrl');
    const resetUrl = new URL('/reset-password', baseUrl);
    resetUrl.searchParams.set('token', rawToken);
    const rendered = await renderPasswordResetEmail({
      locale: user.notificationLocale === 'en' ? 'en' : 'vi',
      baseUrl,
      resetUrl: resetUrl.toString(),
      expiresInMinutes: PASSWORD_RESET_TTL_MINUTES,
    });
    await this.emailService.send({
      to: user.email,
      ...rendered,
      idempotencyKey: `password-reset/${user.publicId}/${tokenHash.slice(0, 16)}`,
    });
  }

  private async createSessionAndResponse(
    user: UserWithRoles,
    metadata: RequestMetadata,
    tx: Prisma.TransactionClient,
  ): Promise<AuthResponse> {
    const expiresAt = this.tokenService.getSessionExpiresAt(new Date());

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
      sessionId: session.publicId,
      user: this.usersService.toPublicIdentity(user),
    };
  }
}
