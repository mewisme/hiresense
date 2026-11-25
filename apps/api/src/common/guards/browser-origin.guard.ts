import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import {
  ACCESS_COOKIE,
  REFRESH_COOKIE,
  parseCookieHeader,
} from '../../modules/auth/utils/session-cookie.util';

const SAFE_METHODS: Record<string, true> = {
  GET: true,
  HEAD: true,
  OPTIONS: true,
};

@Injectable()
export class BrowserOriginGuard implements CanActivate {
  private readonly allowedOrigins: Set<string>;

  constructor(configService: ConfigService) {
    const origins = configService.get<string[]>('cors.allowedOrigins') ?? [];
    this.allowedOrigins = new Set(origins.map((o) => o.toLowerCase()));
  }

  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest<Request>();
    const method = request.method?.toUpperCase() ?? 'GET';

    if (SAFE_METHODS[method]) {
      return true;
    }

    const secFetchSite = request.headers['sec-fetch-site'];
    if (
      typeof secFetchSite === 'string' &&
      secFetchSite.toLowerCase() === 'cross-site'
    ) {
      throw new ForbiddenException('Request origin is not allowed');
    }

    const originHeader = request.headers['origin'];
    const origin =
      typeof originHeader === 'string' ? originHeader.trim() : undefined;

    if (origin !== undefined) {
      if (origin.toLowerCase() === 'null') {
        throw new ForbiddenException('Request origin is not allowed');
      }
      if (!this.allowedOrigins.has(origin.toLowerCase())) {
        throw new ForbiddenException('Request origin is not allowed');
      }
      return true;
    }

    // Origin header is missing: reject if browser session cookies are present
    const cookies = parseCookieHeader(request.headers['cookie']);
    const hasSessionCookie = Boolean(
      cookies[ACCESS_COOKIE] || cookies[REFRESH_COOKIE],
    );

    if (hasSessionCookie) {
      throw new ForbiddenException('Request origin is not allowed');
    }

    // Non-browser / server-to-server caller without cookies or origin: allow to proceed
    return true;
  }
}
