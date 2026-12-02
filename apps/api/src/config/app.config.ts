/**
 * Only an explicit development or test run is treated as local; any other value
 * (production, staging, unset, a typo) is production-like, so a deployment that
 * forgets NODE_ENV fails closed.
 */
export function isLocalEnvironment(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  const mode = env.NODE_ENV?.trim().toLowerCase();
  return mode === 'development' || mode === 'test';
}

/**
 * The development account shortcuts exist only in development and test, and
 * API_DISABLE_DEV_ENDPOINTS=true turns them off there too.
 */
export function resolveDisableDevEndpoints(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  if (!isLocalEnvironment(env)) return true;
  return env.API_DISABLE_DEV_ENDPOINTS?.trim().toLowerCase() === 'true';
}

export const appConfig = () => ({
  app: {
    name: process.env.API_NAME ?? 'HireSense API',
    port: Number(process.env.API_PORT ?? process.env.PORT ?? 3001),
    environment: process.env.NODE_ENV ?? 'development',
    isLocal: isLocalEnvironment(),
    disableDevEndpoints: resolveDisableDevEndpoints(),
  },
});
