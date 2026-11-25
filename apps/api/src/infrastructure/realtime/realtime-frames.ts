import type { RealtimeClientFrame, RealtimeTopic } from '@hiresense/types';
import { z } from 'zod';

const PUBLIC_ID = '[A-Za-z0-9_-]{12}';
const TOPIC_PATTERN = new RegExp(
  `^(me|recruiter:applications|admin:ai-runs|admin:notification-operations|admin:recruiter-requests|application:${PUBLIC_ID}|job:${PUBLIC_ID})$`,
);

export const MAX_SUBSCRIBE_BATCH = 32;

const topic = z.string().regex(TOPIC_PATTERN);

const clientFrameSchema = z.discriminatedUnion('type', [
  z.strictObject({
    v: z.literal(1),
    type: z.literal('authenticate'),
    ticket: z.string().min(16).max(128),
  }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal('subscribe'),
    requestId: z.string().min(1).max(64),
    topics: z.array(topic).min(1).max(MAX_SUBSCRIBE_BATCH),
  }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal('unsubscribe'),
    topics: z.array(topic).min(1).max(MAX_SUBSCRIBE_BATCH),
  }),
  z.strictObject({
    v: z.literal(1),
    type: z.literal('ping'),
    id: z.string().min(1).max(64),
  }),
]);

export function parseClientFrame(raw: string): RealtimeClientFrame | null {
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return null;
  }
  const result = clientFrameSchema.safeParse(json);
  return result.success ? (result.data as RealtimeClientFrame) : null;
}

export function isRealtimeTopic(value: string): value is RealtimeTopic {
  return TOPIC_PATTERN.test(value);
}
