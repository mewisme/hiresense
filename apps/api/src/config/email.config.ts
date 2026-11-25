function positiveInteger(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed <= 0)
    throw new Error(`Expected positive integer, received: ${value}`);
  return parsed;
}

export const emailConfig = () => ({
  email: {
    resendApiKey: process.env.BACKEND_EMAIL_RESEND_API_KEY?.trim() ?? '',
    from:
      process.env.BACKEND_EMAIL_FROM?.trim() ||
      'HireSense <onboarding@resend.dev>',
    publicWebUrl: (
      process.env.BACKEND_EMAIL_WEB_PUBLIC_URL ?? 'http://localhost:3000'
    ).replace(/\/+$/, ''),
    verificationTtlHours: positiveInteger(
      process.env.API_EMAIL_VERIFICATION_TTL_HOURS,
      24,
    ),
  },
});
