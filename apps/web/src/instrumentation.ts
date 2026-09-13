import { webLog } from './lib/server-log';

export function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs')
    webLog('info', 'service_started', { environment: process.env.NODE_ENV ?? 'development' });
}

export function onRequestError(
  error: unknown,
  request: { method: string; path: string },
  context: { routeType: string; routePath: string },
) {
  webLog('error', 'request_failed', {
    method: request.method,
    path: request.path.split('?')[0],
    routeType: context.routeType,
    routePath: context.routePath,
    errorType: error instanceof Error ? error.name : 'UnknownError',
  });
}
