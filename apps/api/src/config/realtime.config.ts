function parseBoolean(
  value: string | undefined,
  name: string,
  fallback: boolean,
): boolean {
  if (value === undefined || value.trim() === '') return fallback;
  const lower = value.trim().toLowerCase();
  if (lower === 'true') return true;
  if (lower === 'false') return false;
  throw new Error(
    `Invalid boolean for ${name}: expected true or false (received: ${value})`,
  );
}

function boundedInt(
  name: string,
  raw: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}`);
  }
  return value;
}

export function resolveRealtimeConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    enabled: parseBoolean(
      env.BACKEND_REALTIME_ENABLED,
      'BACKEND_REALTIME_ENABLED',
      false,
    ),
    maxConnectionsPerSession: boundedInt(
      'BACKEND_REALTIME_MAX_CONNECTIONS_PER_SESSION',
      env.BACKEND_REALTIME_MAX_CONNECTIONS_PER_SESSION,
      8,
      1,
      64,
    ),
    maxSubscriptionsPerConnection: boundedInt(
      'BACKEND_REALTIME_MAX_SUBSCRIPTIONS_PER_CONNECTION',
      env.BACKEND_REALTIME_MAX_SUBSCRIPTIONS_PER_CONNECTION,
      64,
      1,
      256,
    ),
  };
}

export const realtimeConfig = () => ({
  realtime: resolveRealtimeConfig(),
});
