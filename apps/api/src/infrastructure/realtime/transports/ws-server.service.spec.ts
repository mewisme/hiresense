import { describe, expect, it, jest } from '@jest/globals';
import { ConfigService } from '@nestjs/config';
import { EventEmitter } from 'node:events';
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { WebSocket, WebSocketServer } from 'ws';
import type { MetricsService } from '../../metrics/metrics.service';
import type { SessionAuthenticatorService } from '../../../modules/auth/services/session-authenticator.service';
import type { RealtimeHub } from '../hub/realtime-hub';
import type { RealtimeTicketService } from '../realtime-ticket.service';
import {
  MAX_UNAUTHENTICATED_PER_IP,
  REALTIME_WS_PATH,
  WsServerService,
} from './ws-server.service';

const ORIGIN = 'https://hiresense.life';
const IP = '203.0.113.9';

type UpgradeCallback = (ws: WebSocket) => void;

interface Internals {
  wss?: WebSocketServer;
  unauthByIp: Map<string, number>;
  onUpgrade(request: IncomingMessage, socket: Duplex, head: Buffer): void;
}

function build() {
  const config = {
    get: (key: string) =>
      key === 'cors.allowedOrigins' ? [ORIGIN] : undefined,
  } as unknown as ConfigService;
  const metrics = {
    observeRealtimeDenied: jest.fn(),
  } as unknown as MetricsService;
  const service = new WsServerService(
    config,
    { detach: jest.fn() } as unknown as RealtimeHub,
    {} as RealtimeTicketService,
    {} as SessionAuthenticatorService,
    metrics,
  );
  const internals = service as unknown as Internals;
  const handleUpgrade = jest.fn(
    (
      _request: IncomingMessage,
      _socket: Duplex,
      _head: Buffer,
      _callback: UpgradeCallback,
    ) => undefined,
  );
  internals.wss = { handleUpgrade } as unknown as WebSocketServer;
  return { service, internals, handleUpgrade, metrics };
}

function upgradeRequest(): IncomingMessage {
  return {
    url: REALTIME_WS_PATH,
    headers: { origin: ORIGIN, 'x-forwarded-for': IP },
    socket: { remoteAddress: '10.0.0.1' },
  } as unknown as IncomingMessage;
}

function fakeSocket() {
  return { write: jest.fn(), destroy: jest.fn() } as unknown as Duplex;
}

function fakeWs() {
  const ws = new EventEmitter() as EventEmitter & {
    readyState: number;
    terminate: jest.Mock;
    close: jest.Mock;
    ping: jest.Mock;
  };
  ws.readyState = 1;
  ws.terminate = jest.fn();
  ws.close = jest.fn();
  ws.ping = jest.fn();
  return ws as unknown as WebSocket & EventEmitter;
}

describe('WsServerService unauthenticated slot accounting', () => {
  it('grants no slot while the upgrade has not completed', () => {
    const { internals, handleUpgrade } = build();
    for (let i = 0; i < MAX_UNAUTHENTICATED_PER_IP + 5; i += 1) {
      internals.onUpgrade(upgradeRequest(), fakeSocket(), Buffer.alloc(0));
    }
    // handleUpgrade resolved without ever invoking its callback.
    expect(handleUpgrade).toHaveBeenCalledTimes(MAX_UNAUTHENTICATED_PER_IP + 5);
    expect(internals.unauthByIp.size).toBe(0);
  });

  it('counts a completed upgrade once and releases it once on close', () => {
    const { internals, handleUpgrade } = build();
    const ws = fakeWs();
    handleUpgrade.mockImplementationOnce((_r, _s, _h, callback) =>
      callback(ws),
    );

    internals.onUpgrade(upgradeRequest(), fakeSocket(), Buffer.alloc(0));
    expect(internals.unauthByIp.get(IP)).toBe(1);

    ws.emit('close');
    ws.emit('close');
    expect(internals.unauthByIp.has(IP)).toBe(false);
  });

  it('rejects with 429 once the per-IP cap of completed upgrades is reached', () => {
    const { internals, handleUpgrade, metrics } = build();
    handleUpgrade.mockImplementation((_r, _s, _h, callback) =>
      callback(fakeWs()),
    );
    for (let i = 0; i < MAX_UNAUTHENTICATED_PER_IP; i += 1) {
      internals.onUpgrade(upgradeRequest(), fakeSocket(), Buffer.alloc(0));
    }
    const socket = fakeSocket();
    internals.onUpgrade(upgradeRequest(), socket, Buffer.alloc(0));

    expect(socket.write).toHaveBeenCalledWith(
      expect.stringContaining('429 Too Many Requests'),
    );
    expect(metrics.observeRealtimeDenied).toHaveBeenCalledWith('unauth_limit');
    expect(handleUpgrade).toHaveBeenCalledTimes(MAX_UNAUTHENTICATED_PER_IP);
  });

  it('releases the slot and terminates when connection setup throws', () => {
    const { service, internals, handleUpgrade } = build();
    const ws = fakeWs();
    jest
      .spyOn(service as unknown as { onConnection: () => void }, 'onConnection')
      .mockImplementation(() => {
        throw new Error('setup failed');
      });
    handleUpgrade.mockImplementationOnce((_r, _s, _h, callback) =>
      callback(ws),
    );

    internals.onUpgrade(upgradeRequest(), fakeSocket(), Buffer.alloc(0));

    expect(internals.unauthByIp.has(IP)).toBe(false);
    expect(ws.terminate).toHaveBeenCalledTimes(1);
  });
});
