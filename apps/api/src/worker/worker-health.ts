import type { RequestListener, ServerResponse } from 'node:http';

export interface WorkerHealthDeps {
  checkReady: () => Promise<void>;
  renderMetrics: () => Promise<string>;
  metricsContentType: string;
}

function json(response: ServerResponse, statusCode: number, body: unknown) {
  response.writeHead(statusCode, {
    'content-type': 'application/json; charset=utf-8',
  });
  response.end(JSON.stringify(body));
}

export function createWorkerHealthHandler(
  deps: WorkerHealthDeps,
): RequestListener {
  return async (request, response) => {
    if (request.url === '/health') return json(response, 200, { status: 'ok' });
    if (request.url === '/health/ready') {
      try {
        await deps.checkReady();
      } catch {
        return json(response, 503, { status: 'not_ready' });
      }
      return json(response, 200, { status: 'ready' });
    }
    if (request.url === '/metrics') {
      response.writeHead(200, { 'content-type': deps.metricsContentType });
      return response.end(await deps.renderMetrics());
    }
    json(response, 404, { status: 'not_found' });
  };
}
