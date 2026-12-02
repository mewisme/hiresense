import type { FailureCode } from './schema.js';

export class CrawlFailure extends Error {
  constructor(
    readonly code: FailureCode,
    message: string,
  ) {
    super(`${code}: ${message}`);
    this.name = 'CrawlFailure';
  }
}

/** The site throttled the request (HTTP 429 / rate-limit page). Callers requeue without counting an attempt. */
export class ThrottledError extends Error {
  constructor(
    readonly cooldownMs: number,
    message = 'throttled',
  ) {
    super(`RATE_LIMITED: ${message}`);
    this.name = 'ThrottledError';
  }
}
