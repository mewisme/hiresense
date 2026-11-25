export const REALTIME_PROTOCOL_VERSION = 1 as const;
export const REALTIME_HEARTBEAT_MS = 25_000 as const;
export const REALTIME_WS_PATH = '/api/realtime/ws' as const;

export const REALTIME_RESOURCES = [
  'notifications',
  'resume-analysis',
  'matching',
  'recommendations',
  'job-intelligence',
  'applications',
  'interviews',
  'activity',
  'account',
  'access',
  'ai-runs',
  'notification-operations',
  'recruiter-requests',
] as const;

export type RealtimeResource = (typeof REALTIME_RESOURCES)[number];

export type RealtimeStaticTopic =
  | 'me'
  | 'recruiter:applications'
  | 'admin:ai-runs'
  | 'admin:notification-operations'
  | 'admin:recruiter-requests';

export type RealtimeTopic = RealtimeStaticTopic | `application:${string}` | `job:${string}`;

export type RealtimeClientFrame =
  | { v: 1; type: 'authenticate'; ticket: string }
  | {
      v: 1;
      type: 'subscribe';
      requestId: string;
      topics: RealtimeTopic[];
    }
  | { v: 1; type: 'unsubscribe'; topics: RealtimeTopic[] }
  | { v: 1; type: 'ping'; id: string };

export type RealtimeDeniedCode = 'FORBIDDEN' | 'LIMIT_EXCEEDED';

export type RealtimeServerFrame =
  | { v: 1; type: 'ready'; connectionId: string; heartbeatMs: 25000 }
  | {
      v: 1;
      type: 'subscribed';
      requestId: string;
      topics: RealtimeTopic[];
    }
  | {
      v: 1;
      type: 'denied';
      requestId?: string;
      topics: RealtimeTopic[];
      code: RealtimeDeniedCode;
    }
  | {
      v: 1;
      type: 'invalidate';
      id: string;
      topic: RealtimeTopic;
      resource: RealtimeResource;
      entityId?: string;
      occurredAt: string;
    }
  | { v: 1; type: 'pong'; id: string }
  | { v: 1; type: 'reauthenticate' }
  | { v: 1; type: 'session-invalidated' }
  | { v: 1; type: 'email-verified' }
  | { v: 1; type: 'unavailable' };

export interface RealtimeConfigResponse {
  enabled: boolean;
  protocolVersion: 1;
  transports: 'websocket'[];
}

export interface RealtimeTicketResponse {
  ticket: string;
  expiresAt: string;
}

export type RealtimeVerificationTicketResponse =
  { state: 'verified' } | { state: 'pending'; ticket: string; expiresAt: string };

export interface RealtimeVerificationStatusResponse {
  status: 'PENDING' | 'VERIFIED';
}

export interface VerificationWatch {
  capability: string;
  expiresAt: string;
}
