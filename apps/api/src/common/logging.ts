export const LOG_REDACTION_CENSOR = '[REDACTED]';

export const LOG_REDACTION_PATHS = [
  'authorization',
  'cookie',
  'password',
  'passwordHash',
  'refreshToken',
  'refreshTokenHash',
  'accessToken',
  'token',
  'tokenHash',
  'rawText',
  'rawOutput',
  '*.authorization',
  '*.cookie',
  '*.password',
  '*.passwordHash',
  '*.refreshToken',
  '*.refreshTokenHash',
  '*.accessToken',
  '*.token',
  '*.tokenHash',
  '*.rawText',
  '*.rawOutput',
  'p256dh',
  'auth',
  'endpoint',
  'vapidPrivateKey',
  '*.p256dh',
  '*.auth',
  '*.endpoint',
  '*.vapidPrivateKey',
] as const;

interface RequestLogSource {
  id?: unknown;
  method?: unknown;
  url?: unknown;
}

interface ResponseLogSource {
  statusCode?: unknown;
}

export function serializeHttpRequest(request: RequestLogSource) {
  const url = typeof request.url === 'string' ? request.url : '';
  return {
    id:
      typeof request.id === 'string' || typeof request.id === 'number'
        ? request.id
        : undefined,
    method: typeof request.method === 'string' ? request.method : undefined,
    path: url.split('?')[0] || '/',
  };
}

export function serializeHttpResponse(response: ResponseLogSource) {
  return {
    statusCode:
      typeof response.statusCode === 'number' ? response.statusCode : undefined,
  };
}
