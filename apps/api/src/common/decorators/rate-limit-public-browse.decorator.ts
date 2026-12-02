import { applyDecorators, SetMetadata, UseGuards } from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { ThrottlerGuard } from '@nestjs/throttler';

const PUBLIC_BROWSE_KEY = 'hiresense:rate-limit-public-browse';

/**
 * Per-IP limit for anonymous catalog browsing (job search, facets). Much more
 * generous than `expensive`, which would break ordinary pagination; only the
 * `public` throttler applies to these routes.
 */
export function RateLimitPublicBrowse() {
  return applyDecorators(
    SetMetadata(PUBLIC_BROWSE_KEY, true),
    UseGuards(ThrottlerGuard),
  );
}

export function isPublicBrowseRoute(context: ExecutionContext): boolean {
  return Reflect.getMetadata(PUBLIC_BROWSE_KEY, context.getHandler()) === true;
}
