import {
  Injectable,
  Logger,
  OnModuleDestroy,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { RealtimeServerFrame } from '@hiresense/types';
import type { IncomingMessage, Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import { MetricsService } from '../../metrics/metrics.service';
import { SessionAuthenticatorService } from '../../../modules/auth/services/session-authenticator.service';
import {
  CLOSE_LIMIT,
  CLOSE_REAUTH,
  CLOSE_TRY_AGAIN,
  RealtimeHub,
  type RealtimePrincipal,
} from '../hub/realtime-hub';
import { parseClientFrame } from '../realtime-frames';
import { RealtimeTicketService } from '../realtime-ticket.service';
import type { RealtimeConnection } from '../realtime.types';

export const REALTIME_WS_PATH = '/api/realtime/ws';
export const MAX_PAYLOAD_BYTES = 16_384;
export const MAX_BUFFERED_BYTES = 256 * 1024;
export const AUTH_TIMEOUT_MS = 5000;
export const MAX_UNAUTHENTICATED_PER_IP = 10;
export const HEARTBEAT_INTERVAL_MS = 25_000;
export const INACTIVITY_TIMEOUT_MS = 60_000;
const BUCKET_RATE_PER_SECOND = 20;
const BUCKET_BURST = 40;

@Injectable()
export class WsServerService implements OnModuleDestroy {
  private readonly logger = new Logger(WsServerService.name);
  private wss?: WebSocketServer;
  private server?: Server;
  private upgradeHandler?: (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ) => void;
  private readonly unauthByIp = new Map<string, number>();
  private readonly sockets = new Set<WebSocket>();
  private heartbeat?: NodeJS.Timeout;

  constructor(
    private readonly config: ConfigService,
    private readonly hub: RealtimeHub,
    private readonly tickets: RealtimeTicketService,
    private readonly authenticator: SessionAuthenticatorService,
    private readonly metrics: MetricsService,
  ) {}

  /** Attach once to the HTTP server, before listen. No-op when disabled. */
  attach(server: Server): void {
    if (this.wss || !(this.config.get<boolean>('realtime.enabled') ?? false))
      return;
    this.server = server;
    this.wss = new WebSocketServer({
      noServer: true,
      maxPayload: MAX_PAYLOAD_BYTES,
      perMessageDeflate: false,
    });
    this.upgradeHandler = (request, socket, head) =>
      this.onUpgrade(request, socket, head);
    server.on('upgrade', this.upgradeHandler);
    this.heartbeat = setInterval(() => this.sweep(), HEARTBEAT_INTERVAL_MS);
    this.heartbeat.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.heartbeat) clearInterval(this.heartbeat);
    if (this.server && this.upgradeHandler)
      this.server.off('upgrade', this.upgradeHandler);
    for (const socket of this.sockets) socket.terminate();
    this.sockets.clear();
    const wss = this.wss;
    this.wss = undefined;
    if (wss) await new Promise<void>((resolve) => wss.close(() => resolve()));
  }

  private allowedOrigin(request: IncomingMessage): string | undefined {
    const origin = request.headers.origin;
    if (typeof origin !== 'string') return undefined;
    const allowed = this.config.get<string[]>('cors.allowedOrigins') ?? [];
    return allowed.some((entry) => entry.toLowerCase() === origin.toLowerCase())
      ? origin.toLowerCase()
      : undefined;
  }

  private clientIp(request: IncomingMessage): string {
    const remote = request.socket.remoteAddress ?? 'unknown';
    const hops = Number(process.env.API_TRUST_PROXY_HOPS ?? 1);
    const forwarded = request.headers['x-forwarded-for'];
    if (typeof forwarded === 'string' && Number.isFinite(hops) && hops > 0) {
      const parts = forwarded.split(',').map((part) => part.trim());
      const candidate = parts[parts.length - hops];
      if (candidate) return candidate;
    }
    return remote;
  }

  private reject(socket: Duplex, status: string, reason: string): void {
    this.metrics.observeRealtimeDenied(reason);
    socket.write(
      `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
    );
    socket.destroy();
  }

  private onUpgrade(
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): void {
    const path = (request.url ?? '').split('?')[0];
    if (path !== REALTIME_WS_PATH) return;
    const wss = this.wss;
    if (!wss) return;
    const origin = this.allowedOrigin(request);
    if (!origin) return this.reject(socket, '403 Forbidden', 'origin');
    const ip = this.clientIp(request);
    const current = this.unauthByIp.get(ip) ?? 0;
    if (current >= MAX_UNAUTHENTICATED_PER_IP)
      return this.reject(socket, '429 Too Many Requests', 'unauth_limit');
    wss.handleUpgrade(request, socket, head, (ws) => {
      // The slot is granted only once the upgrade has actually completed.
      this.unauthByIp.set(ip, (this.unauthByIp.get(ip) ?? 0) + 1);
      const unauth = { released: false };
      try {
        this.onConnection(ws, origin, ip, unauth);
      } catch (error) {
        this.releaseUnauth(ip, unauth);
        this.sockets.delete(ws);
        this.logger.warn({
          event: 'realtime_connection_setup_failed',
          reason: error instanceof Error ? error.name : 'unknown',
        });
        ws.terminate();
      }
    });
  }

  private releaseUnauth(ip: string, state: { released: boolean }): void {
    if (state.released) return;
    state.released = true;
    const next = (this.unauthByIp.get(ip) ?? 1) - 1;
    if (next <= 0) this.unauthByIp.delete(ip);
    else this.unauthByIp.set(ip, next);
  }

  private onConnection(
    ws: WebSocket,
    origin: string,
    ip: string,
    unauth: { released: boolean },
  ): void {
    this.sockets.add(ws);
    const id = randomUUID();
    let attached = false;
    let authenticating = false;
    let alive = true;
    let lastTraffic = Date.now();
    let tokens = BUCKET_BURST;
    let refilledAt = Date.now();
    (ws as WebSocket & { __hsAlive?: () => boolean }).__hsAlive = () => {
      const ok = alive && Date.now() - lastTraffic <= INACTIVITY_TIMEOUT_MS;
      alive = false;
      return ok;
    };

    const connection: RealtimeConnection = {
      id,
      send: (frame: RealtimeServerFrame) => {
        if (ws.readyState !== WebSocket.OPEN) return false;
        if (ws.bufferedAmount > MAX_BUFFERED_BYTES) {
          ws.close(CLOSE_TRY_AGAIN, 'backpressure');
          return false;
        }
        ws.send(JSON.stringify(frame));
        return true;
      },
      close: (code, reason) => {
        if (ws.readyState === WebSocket.OPEN) ws.close(code, reason);
      },
    };

    const authTimer = setTimeout(() => {
      if (!attached) {
        this.metrics.observeRealtimeDenied('auth_timeout');
        ws.close(CLOSE_REAUTH, 'auth-timeout');
      }
    }, AUTH_TIMEOUT_MS);
    authTimer.unref();

    ws.on('pong', () => {
      alive = true;
      lastTraffic = Date.now();
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) return ws.close(1008, 'protocol');
      const now = Date.now();
      tokens = Math.min(
        BUCKET_BURST,
        tokens + ((now - refilledAt) / 1000) * BUCKET_RATE_PER_SECOND,
      );
      refilledAt = now;
      if (tokens < 1) {
        this.metrics.observeRealtimeDenied('rate_limit');
        return ws.close(CLOSE_LIMIT, 'rate-limit');
      }
      tokens -= 1;
      const frame = parseClientFrame(data.toString('utf8'));
      if (!frame) return ws.close(1008, 'protocol');
      alive = true;
      lastTraffic = now;
      if (!attached) {
        if (frame.type !== 'authenticate' || authenticating)
          return ws.close(1008, 'protocol');
        authenticating = true;
        void this.authenticate(frame.ticket, origin)
          .then((principal) => {
            if (ws.readyState !== WebSocket.OPEN) return;
            if (!principal) {
              this.metrics.observeRealtimeDenied('ticket');
              return ws.close(CLOSE_REAUTH, 'ticket');
            }
            clearTimeout(authTimer);
            this.releaseUnauth(ip, unauth);
            if (!this.hub.attach(connection, principal))
              return ws.close(CLOSE_LIMIT, 'connection-limit');
            attached = true;
          })
          .catch((error: unknown) => {
            this.logger.warn({
              event: 'realtime_authenticate_failed',
              reason: error instanceof Error ? error.name : 'unknown',
            });
            if (ws.readyState === WebSocket.OPEN)
              ws.close(CLOSE_TRY_AGAIN, 'unavailable');
          });
        return;
      }
      void this.hub.handleFrame(id, frame);
    });

    ws.on('error', () => undefined);
    ws.on('close', () => {
      clearTimeout(authTimer);
      this.releaseUnauth(ip, unauth);
      this.sockets.delete(ws);
      this.hub.detach(id);
    });
  }

  private async authenticate(
    ticket: string,
    origin: string,
  ): Promise<RealtimePrincipal | null> {
    const payload = await this.tickets.consume(ticket, origin);
    if (!payload) return null;
    if (payload.kind === 'verification')
      return {
        kind: 'verification',
        userPublicId: payload.userPublicId,
        capabilityExpiresAt: new Date(payload.validUntil),
      };
    try {
      const user = await this.authenticator.authenticateSession(
        payload.sessionPublicId,
        payload.userPublicId,
      );
      return {
        kind: 'user',
        user,
        accessExpiresAt: new Date(payload.validUntil),
      };
    } catch (error) {
      if (error instanceof UnauthorizedException) return null;
      throw error;
    }
  }

  private sweep(): void {
    for (const ws of this.sockets) {
      const check = (ws as WebSocket & { __hsAlive?: () => boolean }).__hsAlive;
      if (check && !check()) {
        ws.terminate();
        continue;
      }
      if (ws.readyState === WebSocket.OPEN) ws.ping();
    }
  }
}
