const DEVELOPMENT_ORIGINS = ['http://localhost:3000', 'http://127.0.0.1:3000'];

export function resolveCorsAllowedOrigins(
  value: string | undefined,
  environment: string,
): string[] {
  const parsed = value?.trim()
    ? [
        ...new Set(
          value.split(',').map((entry) => normalizeOrigin(entry.trim())),
        ),
      ]
    : [];
  if (environment === 'production') return parsed;
  return [...new Set([...DEVELOPMENT_ORIGINS, ...parsed])];
}

export const corsConfig = () => ({
  cors: {
    allowedOrigins: resolveCorsAllowedOrigins(
      process.env.API_CORS_ALLOWED_ORIGINS,
      process.env.NODE_ENV ?? 'development',
    ),
  },
});

function normalizeOrigin(value: string): string {
  if (!value || value === '*')
    throw new Error(
      'API_CORS_ALLOWED_ORIGINS must contain explicit HTTP(S) origins',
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
