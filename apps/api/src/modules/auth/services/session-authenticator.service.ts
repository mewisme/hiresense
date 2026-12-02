import { Injectable, UnauthorizedException } from '@nestjs/common';
import { AuthSessionsRepository } from '../repositories/auth-sessions.repository';
import type { AuthenticatedUser } from '../types/authenticated-user.type';
import type { AppRole } from '../types/role.type';
import { parseAppRoles } from '../utils/role.util';
import { TokenService } from './token.service';

type SessionWithUser = NonNullable<
  Awaited<ReturnType<AuthSessionsRepository['findByPublicIdWithUser']>>
>;

export interface AuthenticatedAccess {
  user: AuthenticatedUser;
  accessExpiresAt: Date;
  sessionExpiresAt: Date;
}

/** Single source of truth for "is this session still valid" (HTTP guard and realtime). */
@Injectable()
export class SessionAuthenticatorService {
  constructor(
    private readonly tokenService: TokenService,
    private readonly sessionsRepository: AuthSessionsRepository,
  ) {}

  async authenticateAccessToken(token: string): Promise<AuthenticatedAccess> {
    const payload = await this.tokenService.verifyAccessToken(token);
    const session = await this.sessionsRepository.findByPublicIdWithUser(
      payload.sid,
    );
    const user = this.toAuthenticatedUser(session, payload.sub);
    return {
      user,
      accessExpiresAt: new Date((payload.exp ?? 0) * 1000),
      sessionExpiresAt: session!.expiresAt,
    };
  }

  async authenticateSession(
    sessionPublicId: string,
    expectedUserPublicId: string,
  ): Promise<AuthenticatedUser> {
    const session =
      await this.sessionsRepository.findByPublicIdWithUser(sessionPublicId);
    return this.toAuthenticatedUser(session, expectedUserPublicId);
  }

  private toAuthenticatedUser(
    session: SessionWithUser | null,
    expectedUserPublicId: string,
  ): AuthenticatedUser {
    const now = new Date();
    if (
      !session ||
      session.user.publicId !== expectedUserPublicId ||
      session.revokedAt !== null ||
      session.expiresAt <= now ||
      this.tokenService.isSessionPastAbsoluteLifetime(session.createdAt, now)
    ) {
      throw new UnauthorizedException('Session is no longer active');
    }
    if (session.user.status !== 'ACTIVE') {
      throw new UnauthorizedException('Account is not active');
    }
    let roles: AppRole[];
    try {
      roles = parseAppRoles(
        session.user.userRoles.map(({ role }) => role.code),
      );
    } catch {
      throw new UnauthorizedException('Account contains invalid roles');
    }
    return {
      id: session.user.id,
      publicId: session.user.publicId,
      sessionId: session.id,
      sessionPublicId: session.publicId,
      email: session.user.email,
      roles,
    };
  }
}
