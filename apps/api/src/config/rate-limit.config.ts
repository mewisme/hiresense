export const rateLimitConfig = () => ({
  rateLimit: {
    expensive: {
      limit: Number(
        process.env.API_RATE_LIMIT_EXPENSIVE_MAX ??
          (process.env.NODE_ENV === 'production' ||
          process.env.JEST_WORKER_ID !== undefined
            ? 10
            : 500),
      ),
      ttlMs: Number(process.env.API_RATE_LIMIT_EXPENSIVE_TTL_MS ?? 60000),
    },
    // Anonymous catalog browsing (job search, facets): per IP, generous enough
    // for ordinary pagination and filtering.
    public: {
      limit: Number(
        process.env.API_RATE_LIMIT_PUBLIC_MAX ??
          (process.env.NODE_ENV === 'production' ||
          process.env.JEST_WORKER_ID !== undefined
            ? 120
            : 1000),
      ),
      ttlMs: Number(process.env.API_RATE_LIMIT_PUBLIC_TTL_MS ?? 60000),
    },
    emailVerification: {
      cooldownMs: 5 * 60 * 1000,
      emailHourlyLimit: 2,
      emailDailyLimit: 3,
      ipHourlyLimit: 5,
      globalDailyLimit: 50,
    },
    // Per-account failed-credential throttle: after maxFailures inside windowMs
    // the account refuses attempts for baseLockMs, doubling on each further
    // failure up to maxLockMs. Counters live levelTtlMs after the last lock.
    loginFailure: {
      maxFailures: 10,
      windowMs: 15 * 60 * 1000,
      baseLockMs: 60 * 1000,
      maxLockMs: 15 * 60 * 1000,
      levelTtlMs: 24 * 60 * 60 * 1000,
    },
  },
});

export function resolveRateLimitTracker(request: {
  user?: unknown;
  ip?: unknown;
}): string {
  const user = request.user;
  if (typeof user === 'object' && user !== null && 'publicId' in user) {
    const publicId = (user as { publicId?: unknown }).publicId;
    if (typeof publicId === 'string' && publicId.length > 0)
      return `user:${publicId}`;
  }
  return `ip:${typeof request.ip === 'string' && request.ip.length > 0 ? request.ip : 'unknown'}`;
}
