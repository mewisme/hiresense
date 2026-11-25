import type { Page, Route, WebSocketRoute } from '@playwright/test';

export const WS_PATTERN = /\/api\/realtime\/ws$/;

export async function json(route: Route, body: unknown, status = 200) {
  await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
}

export interface RealtimeMock {
  /** Invalidate frame as the server would send it. */
  invalidate(topic: string, resource: string, entityId?: string): void;
  push(frame: Record<string, unknown>): void;
  /** Closes every live socket and refuses new ones (server/Valkey outage). */
  outage(code?: number): void;
  restore(): void;
  connections(): number;
  subscribedTopics(): string[];
  tickets(): number;
}

/**
 * Installs the realtime discovery/ticket endpoints and a scripted WebSocket server.
 * Register AFTER the page's REST fixture so these routes win; everything else falls back.
 */
export async function installRealtime(
  page: Page,
  options: { verification?: boolean } = {},
): Promise<RealtimeMock> {
  const sockets = new Set<WebSocketRoute>();
  const topics = new Set<string>();
  let refuse = false;
  let connections = 0;
  let tickets = 0;
  let seq = 0;

  await page.route('**/api/realtime/**', async (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/realtime/config')
      return json(route, { enabled: true, protocolVersion: 1, transports: ['websocket'] });
    if (pathname === '/api/realtime/tickets') {
      tickets++;
      return json(route, {
        ticket: `ticket-${tickets}`.padEnd(24, 'x'),
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
      });
    }
    if (options.verification && pathname === '/api/realtime/verification/tickets') {
      tickets++;
      return json(route, {
        state: 'pending',
        ticket: `vticket-${tickets}`.padEnd(24, 'x'),
        expiresAt: new Date(Date.now() + 30_000).toISOString(),
      });
    }
    if (options.verification && pathname === '/api/realtime/verification/status')
      return json(route, { status: 'PENDING' });
    return route.fallback();
  });

  await page.routeWebSocket(WS_PATTERN, (ws) => {
    connections++;
    if (refuse) {
      void ws.close({ code: 1013, reason: 'unavailable' });
      return;
    }
    sockets.add(ws);
    ws.onClose(() => sockets.delete(ws));
    ws.onMessage((raw) => {
      const frame = JSON.parse(String(raw)) as {
        type: string;
        requestId?: string;
        id?: string;
        topics?: string[];
      };
      if (frame.type === 'authenticate')
        ws.send(
          JSON.stringify({
            v: 1,
            type: 'ready',
            connectionId: `conn-${connections}`,
            heartbeatMs: 25000,
          }),
        );
      else if (frame.type === 'subscribe') {
        for (const topic of frame.topics ?? []) topics.add(topic);
        ws.send(
          JSON.stringify({
            v: 1,
            type: 'subscribed',
            requestId: frame.requestId,
            topics: frame.topics,
          }),
        );
      } else if (frame.type === 'unsubscribe')
        for (const topic of frame.topics ?? []) topics.delete(topic);
      else if (frame.type === 'ping') ws.send(JSON.stringify({ v: 1, type: 'pong', id: frame.id }));
    });
  });

  const push = (frame: Record<string, unknown>) => {
    for (const ws of sockets) ws.send(JSON.stringify({ v: 1, ...frame }));
  };
  return {
    push,
    invalidate: (topic, resource, entityId) =>
      push({
        type: 'invalidate',
        id: `evt-${++seq}`,
        topic,
        resource,
        ...(entityId ? { entityId } : {}),
        occurredAt: new Date().toISOString(),
      }),
    outage: (code = 1013) => {
      refuse = true;
      for (const ws of [...sockets]) void ws.close({ code, reason: 'unavailable' });
    },
    restore: () => {
      refuse = false;
    },
    connections: () => connections,
    subscribedTopics: () => [...topics],
    tickets: () => tickets,
  };
}
