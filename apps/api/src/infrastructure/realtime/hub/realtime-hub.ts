import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type {
  RealtimeClientFrame,
  RealtimeResource,
  RealtimeServerFrame,
  RealtimeTopic,
} from '@hiresense/types';
import { MetricsService } from '../../metrics/metrics.service';
import { SessionAuthenticatorService } from '../../../modules/auth/services/session-authenticator.service';
import type { AuthenticatedUser } from '../../../modules/auth/types/authenticated-user.type';
import { RealtimeRoutingRepository } from '../realtime-routing.repository';
import { REALTIME_BUS } from '../realtime.tokens';
import type {
  RealtimeAudience,
  RealtimeBus,
  RealtimeBusMessage,
  RealtimeConnection,
} from '../realtime.types';
import { RealtimeTopicPolicy } from './realtime-topic.policy';

export type RealtimePrincipal =
  | {
      kind: 'user';
      user: AuthenticatedUser;
      accessExpiresAt: Date;
    }
  | { kind: 'verification'; userPublicId: string; capabilityExpiresAt: Date };

export const REALTIME_BATCH_MS = 100;
export const REALTIME_REVALIDATE_MS = 30_000;
export const REALTIME_MAX_PENDING = 1024;

export const CLOSE_NORMAL = 1000;
export const CLOSE_TRY_AGAIN = 1013;
export const CLOSE_REAUTH = 4401;
export const CLOSE_FORBIDDEN = 4403;
export const CLOSE_LIMIT = 4429;

interface ConnectionState {
  connection: RealtimeConnection;
  principal: RealtimePrincipal;
  topics: Set<RealtimeTopic>;
  closed: boolean;
}

interface PendingEvent {
  state: ConnectionState;
  topic: RealtimeTopic;
  resource: RealtimeResource;
  entityId?: string;
  audience: RealtimeAudience;
  id: string;
  occurredAt: string;
}

function sessionOf(state: ConnectionState): string | undefined {
  return state.principal.kind === 'user'
    ? state.principal.user.sessionPublicId
    : undefined;
}

function userOf(state: ConnectionState): string {
  return state.principal.kind === 'user'
    ? state.principal.user.publicId
    : state.principal.userPublicId;
}

@Injectable()
export class RealtimeHub implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(RealtimeHub.name);
  private readonly connections = new Map<string, ConnectionState>();
  private pending = new Map<string, PendingEvent>();
  private flushTimer?: NodeJS.Timeout;
  private revalidateTimer?: NodeJS.Timeout;
  private unsubscribeBus?: () => Promise<void>;
  private unlistenStatus?: () => void;
  private busReady = false;

  constructor(
    @Inject(REALTIME_BUS) private readonly bus: RealtimeBus,
    private readonly config: ConfigService,
    private readonly policy: RealtimeTopicPolicy,
    private readonly authenticator: SessionAuthenticatorService,
    private readonly routing: RealtimeRoutingRepository,
    private readonly metrics: MetricsService,
  ) {}

  get enabled(): boolean {
    return this.config.get<boolean>('realtime.enabled') ?? false;
  }

  isReady(): boolean {
    return this.busReady;
  }

  async onModuleInit(): Promise<void> {
    if (!this.enabled) return;
    this.unlistenStatus = this.bus.onStatus((status) => {
      this.busReady = status === 'ready';
      if (!this.busReady) this.degradeAll();
    });
    this.unsubscribeBus = await this.bus.subscribe((message) =>
      this.onBusMessage(message),
    );
    this.revalidateTimer = setInterval(() => {
      void this.revalidateAll();
    }, REALTIME_REVALIDATE_MS);
    this.revalidateTimer.unref();
  }

  async onModuleDestroy(): Promise<void> {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    if (this.revalidateTimer) clearInterval(this.revalidateTimer);
    this.unlistenStatus?.();
    for (const state of [...this.connections.values()])
      this.close(state, CLOSE_TRY_AGAIN, 'shutdown');
    await this.unsubscribeBus?.();
  }

  /** Returns false when the per-session connection limit is exceeded. */
  attach(
    connection: RealtimeConnection,
    principal: RealtimePrincipal,
  ): boolean {
    if (principal.kind === 'user') {
      const limit =
        this.config.get<number>('realtime.maxConnectionsPerSession') ?? 8;
      let count = 0;
      for (const state of this.connections.values())
        if (sessionOf(state) === principal.user.sessionPublicId) count += 1;
      if (count >= limit) {
        this.metrics.observeRealtimeDenied('connection_limit');
        return false;
      }
    }
    const state: ConnectionState = {
      connection,
      principal,
      topics: new Set(),
      closed: false,
    };
    this.connections.set(connection.id, state);
    this.metrics.setRealtimeConnections(this.connections.size);
    if (!this.busReady) {
      this.send(state, { v: 1, type: 'unavailable' });
      this.close(state, CLOSE_TRY_AGAIN, 'unavailable');
      return true;
    }
    this.send(state, {
      v: 1,
      type: 'ready',
      connectionId: connection.id,
      heartbeatMs: 25000,
    });
    if (principal.kind === 'verification') void this.checkVerification(state);
    return true;
  }

  detach(connectionId: string): void {
    const state = this.connections.get(connectionId);
    if (!state) return;
    state.closed = true;
    this.connections.delete(connectionId);
    for (const [key, event] of this.pending)
      if (event.state === state) this.pending.delete(key);
    this.metrics.setRealtimeConnections(this.connections.size);
  }

  async handleFrame(
    connectionId: string,
    frame: RealtimeClientFrame,
  ): Promise<void> {
    const state = this.connections.get(connectionId);
    if (!state || state.closed) return;
    try {
      if (frame.type === 'ping') {
        this.send(state, { v: 1, type: 'pong', id: frame.id });
      } else if (frame.type === 'unsubscribe') {
        for (const topic of frame.topics) state.topics.delete(topic);
      } else if (frame.type === 'subscribe') {
        await this.subscribe(state, frame.requestId, frame.topics);
      } else {
        // Duplicate authenticate after the handshake is a protocol violation.
        this.close(state, 1008, 'protocol');
      }
    } catch (error) {
      this.failInfrastructure(state, error);
    }
  }

  private async subscribe(
    state: ConnectionState,
    requestId: string,
    topics: RealtimeTopic[],
  ): Promise<void> {
    const unique = [...new Set(topics)];
    if (state.principal.kind !== 'user') {
      this.metrics.observeRealtimeDenied('forbidden');
      this.send(state, {
        v: 1,
        type: 'denied',
        requestId,
        topics: unique,
        code: 'FORBIDDEN',
      });
      return;
    }
    const actor = state.principal.user;
    const limit =
      this.config.get<number>('realtime.maxSubscriptionsPerConnection') ?? 64;
    const allowed: RealtimeTopic[] = [];
    const forbidden: RealtimeTopic[] = [];
    const overLimit: RealtimeTopic[] = [];
    let total = state.topics.size;
    for (const topic of unique) {
      if (state.topics.has(topic)) {
        allowed.push(topic);
        continue;
      }
      if (total >= limit) {
        overLimit.push(topic);
        continue;
      }
      if (await this.policy.canSubscribe(actor, topic)) {
        allowed.push(topic);
        state.topics.add(topic);
        total += 1;
      } else forbidden.push(topic);
    }
    if (state.closed) return;
    if (allowed.length > 0)
      this.send(state, {
        v: 1,
        type: 'subscribed',
        requestId,
        topics: allowed,
      });
    if (forbidden.length > 0) {
      this.metrics.observeRealtimeDenied('forbidden');
      this.send(state, {
        v: 1,
        type: 'denied',
        requestId,
        topics: forbidden,
        code: 'FORBIDDEN',
      });
    }
    if (overLimit.length > 0) {
      this.metrics.observeRealtimeDenied('subscription_limit');
      this.send(state, {
        v: 1,
        type: 'denied',
        requestId,
        topics: overLimit,
        code: 'LIMIT_EXCEEDED',
      });
    }
  }

  // ---- bus fan-in -------------------------------------------------------

  onBusMessage(message: RealtimeBusMessage): void {
    const { audience } = message;
    let urgent = false;
    for (const state of this.connections.values()) {
      if (state.closed) continue;
      if (state.principal.kind === 'verification') {
        if (
          audience.kind === 'verification' &&
          audience.userId === state.principal.userPublicId
        ) {
          this.send(state, { v: 1, type: 'email-verified' });
          this.close(state, CLOSE_NORMAL, 'verified');
        }
        continue;
      }
      const me = state.principal.user;
      if (audience.kind === 'session') {
        if (audience.sessionId === me.sessionPublicId) {
          this.send(state, { v: 1, type: 'session-invalidated' });
          this.close(state, CLOSE_FORBIDDEN, 'session');
        }
        continue;
      }
      if (audience.kind === 'user' && audience.userId === me.publicId) {
        if (message.resource === 'access') {
          urgent = true;
          void this.revalidateConnection(state);
        }
        this.enqueue(state, 'me', message);
        continue;
      }
      if (audience.kind === 'application') {
        this.enqueue(state, `application:${audience.applicationId}`, message);
        this.enqueue(state, 'recruiter:applications', message);
        if (audience.candidateUserId === me.publicId)
          this.enqueue(state, 'me', message);
      } else if (audience.kind === 'job') {
        this.enqueue(state, `job:${audience.jobId}`, message);
      } else if (audience.kind === 'admin') {
        this.enqueue(state, `admin:${audience.stream}`, message);
      }
    }
    if (this.pending.size > 0)
      this.scheduleFlush(urgent ? 0 : REALTIME_BATCH_MS);
  }

  private enqueue(
    state: ConnectionState,
    topic: RealtimeTopic,
    message: RealtimeBusMessage,
  ): void {
    if (!state.topics.has(topic)) return;
    const key = `${state.connection.id}\u0000${topic}\u0000${message.resource}\u0000${message.entityId ?? ''}`;
    if (this.pending.has(key)) {
      this.metrics.observeRealtimeEvent(message.resource, 'coalesced');
      return;
    }
    if (this.pending.size >= REALTIME_MAX_PENDING) {
      // Never drop silently: force a REST reconcile via reconnect.
      this.metrics.observeRealtimeEvent(message.resource, 'overflow');
      this.send(state, { v: 1, type: 'unavailable' });
      this.close(state, CLOSE_TRY_AGAIN, 'overflow');
      return;
    }
    this.pending.set(key, {
      state,
      topic,
      resource: message.resource,
      entityId: message.entityId,
      audience: message.audience,
      id: message.id,
      occurredAt: message.occurredAt,
    });
  }

  private scheduleFlush(delayMs: number): void {
    if (this.flushTimer) {
      if (delayMs > 0) return;
      clearTimeout(this.flushTimer);
    }
    this.flushTimer = setTimeout(() => {
      this.flushTimer = undefined;
      void this.flush();
    }, delayMs);
    this.flushTimer.unref();
  }

  async flush(): Promise<void> {
    const batch = [...this.pending.values()];
    this.pending = new Map();
    if (batch.length === 0) return;
    const sessionValid = new Map<string, Promise<boolean>>();
    const topicAllowed = new Map<string, Promise<boolean>>();
    for (const event of batch) {
      const { state } = event;
      if (state.closed || state.principal.kind !== 'user') continue;
      const actor = state.principal.user;
      try {
        let live = sessionValid.get(actor.sessionPublicId);
        if (!live) {
          live = this.sessionStillValid(actor);
          sessionValid.set(actor.sessionPublicId, live);
        }
        if (!(await live)) {
          this.invalidateSession(state);
          continue;
        }
        const companyKey =
          event.topic === 'recruiter:applications' &&
          event.audience.kind === 'application'
            ? event.audience.companyId
            : '';
        const key = `${actor.publicId}\u0000${event.topic}\u0000${companyKey}\u0000${event.audience.kind === 'application' ? event.audience.applicationId : ''}`;
        let allowed = topicAllowed.get(key);
        if (!allowed) {
          allowed = this.policy.canReceive(actor, event.topic, event.audience);
          topicAllowed.set(key, allowed);
        }
        if (!(await allowed)) {
          if (event.topic !== 'recruiter:applications')
            this.withdraw(state, event.topic);
          this.metrics.observeRealtimeEvent(event.resource, 'denied');
          continue;
        }
        if (state.closed) continue;
        const sent = this.send(state, {
          v: 1,
          type: 'invalidate',
          id: event.id,
          topic: event.topic,
          resource: event.resource,
          ...(event.entityId === undefined ? {} : { entityId: event.entityId }),
          occurredAt: event.occurredAt,
        });
        this.metrics.observeRealtimeEvent(
          event.resource,
          sent ? 'delivered' : 'dropped',
        );
      } catch (error) {
        this.failInfrastructure(state, error);
      }
    }
  }

  // ---- revalidation -----------------------------------------------------

  private async sessionStillValid(user: AuthenticatedUser): Promise<boolean> {
    try {
      await this.authenticator.authenticateSession(
        user.sessionPublicId,
        user.publicId,
      );
      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) return false;
      throw error;
    }
  }

  private invalidateSession(state: ConnectionState): void {
    if (state.principal.kind !== 'user') return;
    const sessionId = state.principal.user.sessionPublicId;
    for (const other of this.connections.values())
      if (sessionOf(other) === sessionId) {
        this.send(other, { v: 1, type: 'session-invalidated' });
        this.close(other, CLOSE_FORBIDDEN, 'session');
      }
  }

  private withdraw(state: ConnectionState, topic: RealtimeTopic): void {
    if (!state.topics.delete(topic)) return;
    this.metrics.observeRealtimeDenied('forbidden');
    this.send(state, {
      v: 1,
      type: 'denied',
      topics: [topic],
      code: 'FORBIDDEN',
    });
  }

  /** Re-checks the session, access-token lifetime and every subscription. */
  async revalidateConnection(state: ConnectionState): Promise<void> {
    if (state.closed) return;
    try {
      if (state.principal.kind === 'verification') {
        await this.checkVerification(state);
        return;
      }
      const user = state.principal.user;
      if (state.principal.accessExpiresAt.getTime() <= Date.now()) {
        this.send(state, { v: 1, type: 'reauthenticate' });
        this.close(state, CLOSE_REAUTH, 'reauthenticate');
        return;
      }
      if (!(await this.sessionStillValid(user))) {
        this.invalidateSession(state);
        return;
      }
      // Fresh roles for topic checks; the session check above proved validity.
      const fresh = await this.authenticator.authenticateSession(
        user.sessionPublicId,
        user.publicId,
      );
      state.principal = { ...state.principal, user: fresh };
      for (const topic of [...state.topics]) {
        if (state.closed) return;
        if (!(await this.policy.canSubscribe(fresh, topic)))
          this.withdraw(state, topic);
      }
    } catch (error) {
      this.failInfrastructure(state, error);
    }
  }

  private async revalidateAll(): Promise<void> {
    for (const state of [...this.connections.values()])
      await this.revalidateConnection(state);
  }

  private async checkVerification(state: ConnectionState): Promise<void> {
    if (state.principal.kind !== 'verification' || state.closed) return;
    if (state.principal.capabilityExpiresAt.getTime() <= Date.now()) {
      this.close(state, CLOSE_REAUTH, 'expired');
      return;
    }
    try {
      const status = await this.routing.findUserVerification(
        state.principal.userPublicId,
      );
      if (!status || !status.active) {
        this.close(state, CLOSE_REAUTH, 'expired');
      } else if (status.verified) {
        this.send(state, { v: 1, type: 'email-verified' });
        this.close(state, CLOSE_NORMAL, 'verified');
      }
    } catch (error) {
      this.failInfrastructure(state, error);
    }
  }

  // ---- degradation ------------------------------------------------------

  private degradeAll(): void {
    for (const state of [...this.connections.values()]) {
      this.send(state, { v: 1, type: 'unavailable' });
      this.close(state, CLOSE_TRY_AGAIN, 'unavailable');
    }
  }

  private failInfrastructure(state: ConnectionState, error: unknown): void {
    this.logger.warn({
      event: 'realtime_hub_infrastructure_error',
      reason: error instanceof Error ? error.name : 'unknown',
    });
    this.send(state, { v: 1, type: 'unavailable' });
    this.close(state, CLOSE_TRY_AGAIN, 'unavailable');
  }

  private send(state: ConnectionState, frame: RealtimeServerFrame): boolean {
    if (state.closed) return false;
    return state.connection.send(frame);
  }

  private close(state: ConnectionState, code: number, reason: string): void {
    if (state.closed) return;
    state.closed = true;
    this.connections.delete(state.connection.id);
    for (const [key, event] of this.pending)
      if (event.state === state) this.pending.delete(key);
    this.metrics.setRealtimeConnections(this.connections.size);
    state.connection.close(code, reason);
  }

  /** Test/diagnostic helper. */
  connectionCount(): number {
    return this.connections.size;
  }

  userIdOfConnection(connectionId: string): string | undefined {
    const state = this.connections.get(connectionId);
    return state ? userOf(state) : undefined;
  }
}
