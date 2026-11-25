import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';

import type { Request } from 'express';

import { SessionAuthenticatorService } from '../services/session-authenticator.service';
import type { AuthenticatedUser } from '../types/authenticated-user.type';
import { getAccessTokenFromRequest } from '../utils/session-cookie.util';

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
