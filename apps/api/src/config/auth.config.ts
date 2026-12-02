export const JWT_SECRET_MIN_BYTES = 32;

export function validateJwtSecret(
  value: string | undefined,
  name: string,
): string {
  if (!value?.trim()) throw new Error(`${name} is required`);
  if (Buffer.byteLength(value, 'utf8') < JWT_SECRET_MIN_BYTES)
    throw new Error(`${name} must be at least ${JWT_SECRET_MIN_BYTES} bytes`);
  if (/^(change-me|replace-me|secret)$/i.test(value.trim()))
    throw new Error(`${name} must not use a placeholder value`);
  return value;
}

export function resolveAuthConfig(
  environment: NodeJS.ProcessEnv = process.env,
) {
  const accessTokenSecret = validateJwtSecret(
    environment.API_AUTH_JWT_ACCESS_SECRET,
    'API_AUTH_JWT_ACCESS_SECRET',
  );
  const refreshTokenSecret = validateJwtSecret(
    environment.API_AUTH_JWT_REFRESH_SECRET,
    'API_AUTH_JWT_REFRESH_SECRET',
  );
  if (accessTokenSecret === refreshTokenSecret)
    throw new Error('JWT access and refresh secrets must be different');

  return {
    auth: {
      accessTokenSecret,
      refreshTokenSecret,
      accessTokenTtl: environment.API_AUTH_JWT_ACCESS_TTL ?? '15m',
      refreshTokenTtl:
        environment.API_AUTH_JWT_REFRESH_TTL ??
        (environment.NODE_ENV === 'production' ? '30d' : '365d'),
      // Absolute cap from sign-in, however often the refresh token rotates.
      sessionMaxAge: environment.API_AUTH_SESSION_MAX_AGE ?? '30d',
    },
  };
}

export const authConfig = () => resolveAuthConfig();
