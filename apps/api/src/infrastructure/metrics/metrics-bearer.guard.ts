import { createHash, timingSafeEqual } from 'node:crypto';
import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request, Response } from 'express';

const BEARER = /^Bearer[ ]+(\S+)$/i;

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * `/api/metrics` requires the internal service credential (`AI_SERVICE_API_KEY`,
 * already mounted into the scraper). Fails closed when no key is configured.
 */
@Injectable()
export class MetricsBearerGuard implements CanActivate {
  constructor(private readonly config: ConfigService) {}

  canActivate(context: ExecutionContext): boolean {
    const http = context.switchToHttp();
    const request = http.getRequest<Request>();
    const expected = this.config.get<string>('ai.serviceApiKey');
    const header = request.headers?.authorization;
    const supplied =
      typeof header === 'string' ? BEARER.exec(header.trim())?.[1] : undefined;

    // Hash both sides so the comparison is constant-time regardless of length.
    const authorized =
      Boolean(expected) &&
      supplied !== undefined &&
      timingSafeEqual(digest(supplied), digest(expected as string));
    if (authorized) return true;

    http.getResponse<Response>().setHeader('WWW-Authenticate', 'Bearer');
    throw new UnauthorizedException('Unauthorized');
  }
}
