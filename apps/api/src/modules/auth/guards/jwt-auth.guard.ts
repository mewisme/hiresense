import {
  CanActivate,
  ConflictException,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { Request } from 'express';

import { SessionAuthenticatorService } from '../services/session-authenticator.service';
import type { AuthenticatedUser } from '../types/authenticated-user.type';
import { getAccessTokenFromRequest } from '../utils/session-cookie.util';

export const EXPECTED_SESSION_HEADER = 'x-hiresense-expected-session';

type AuthenticatedRequest = Request & {
  user?: AuthenticatedUser;
};

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly authenticator: SessionAuthenticatorService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();

    const token = this.extractBearerToken(request);

    const { user } = await this.authenticator.authenticateAccessToken(token);

    // A browser tab that knows which session it acted under sends it back; if
    // another tab has since switched the shared cookie to a different session,
    // the mutation must not run under the new identity.
    const expected = request.headers[EXPECTED_SESSION_HEADER];
    if (expected !== undefined && expected !== user.sessionPublicId) {
      throw new ConflictException({
        statusCode: 409,
        error: 'Conflict',
        code: 'AUTH_SESSION_CHANGED',
        message: 'The signed-in session changed. Reload and try again.',
      });
    }

    request.user = user;

    return true;
  }

  private extractBearerToken(request: Request): string {
    const token = getAccessTokenFromRequest(request);
    if (!token) {
      throw new UnauthorizedException('Bearer access token is required');
    }
    return token;
  }
}
