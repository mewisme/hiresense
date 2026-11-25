import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createWorkerHealthHandler } from './worker-health';

const servers: Server[] = [];

async function listen(deps: Parameters<typeof createWorkerHealthHandler>[0]) {
  const server = createServer(createWorkerHealthHandler(deps));
  servers.push(server);
  await new Promise<void>((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve()),
  );
  const { port } = server.address() as AddressInfo;
  return `http://127.0.0.1:${port}`;
}

function deps(
  checkReady: () => Promise<void> = async () => undefined,
): Parameters<typeof createWorkerHealthHandler>[0] {
  return {
    checkReady,
    renderMetrics: async () => '# HELP up\nup 1\n',
    metricsContentType: 'text/plain; version=0.0.4; charset=utf-8',
  };
}

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve) => server.close(() => resolve())),
      ),
  );
});

describe('createWorkerHealthHandler', () => {
  it('returns 200 ready once every dependency check succeeds', async () => {
    const checkReady = jest.fn(async () => undefined);
    const base = await listen(deps(checkReady));

    const response = await fetch(`${base}/health/ready`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ready' });
    expect(checkReady).toHaveBeenCalledTimes(1);
  });

  it('returns 503 not_ready when a dependency check fails', async () => {
    const base = await listen(
      deps(async () => {
        throw new Error('notification queue down');
      }),
    );

    const response = await fetch(`${base}/health/ready`);

    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ status: 'not_ready' });
  });

  it('keeps liveness independent of readiness', async () => {
    const checkReady = jest.fn(async () => {
      throw new Error('down');
    });
    const base = await listen(deps(checkReady));

    const response = await fetch(`${base}/health`);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(checkReady).not.toHaveBeenCalled();
  });

  it('serves metrics with the registry content type', async () => {
    const base = await listen(deps());

    const response = await fetch(`${base}/metrics`);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe(
      'text/plain; version=0.0.4; charset=utf-8',
    );
    expect(await response.text()).toContain('up 1');
  });

  it('returns 404 for unknown paths', async () => {
    const base = await listen(deps());

    const response = await fetch(`${base}/unknown`);

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ status: 'not_found' });
  });
});
