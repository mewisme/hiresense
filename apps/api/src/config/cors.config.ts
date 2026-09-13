const DEVELOPMENT_ORIGIN = 'http://localhost:3000';

export function resolveCorsAllowedOrigins(
  value: string | undefined,
  environment: string,
): string[] {
  if (!value?.trim())
    return environment === 'production' ? [] : [DEVELOPMENT_ORIGIN];

  return [
    ...new Set(value.split(',').map((entry) => normalizeOrigin(entry.trim()))),
  ];
}

export const corsConfig = () => ({
  cors: {
    allowedOrigins: resolveCorsAllowedOrigins(
      process.env.CORS_ALLOWED_ORIGINS,
      process.env.NODE_ENV ?? 'development',
    ),
  },
});

function normalizeOrigin(value: string): string {
  if (!value || value === '*')
    throw new Error(
      'CORS_ALLOWED_ORIGINS must contain explicit HTTP(S) origins',
    );

  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Invalid CORS origin: ${value}`);
  }

  if (
    !['http:', 'https:'].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.pathname !== '/' ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      `CORS origin must be an HTTP(S) origin without path/query/fragment: ${value}`,
    );
  }

  return url.origin;
}
