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
    emailVerification: {
      cooldownMs: 5 * 60 * 1000,
      emailHourlyLimit: 2,
      emailDailyLimit: 3,
      ipHourlyLimit: 5,
      globalDailyLimit: 50,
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
