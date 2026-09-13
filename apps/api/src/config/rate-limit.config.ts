export const rateLimitConfig = () => ({
  rateLimit: {
    expensive: {
      limit: Number(process.env.EXPENSIVE_OPERATION_RATE_LIMIT_MAX ?? 10),
      ttlMs: Number(process.env.EXPENSIVE_OPERATION_RATE_LIMIT_TTL_MS ?? 60000),
    },
    emailVerification: {
      cooldownMs: 60000,
      emailHourlyLimit: 5,
      emailDailyLimit: 10,
      ipHourlyLimit: 10,
      globalDailyLimit: 80,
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
