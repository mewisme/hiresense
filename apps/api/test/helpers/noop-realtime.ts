import type { DomainRealtimePublisher } from '../../src/infrastructure/realtime/domain-realtime.publisher';
import type { AiRunRealtimeNotifier } from '../../src/modules/ai-run-recovery/ai-run-realtime.notifier';

const resolved = async (): Promise<void> => undefined;

/**
 * Hand-built services in DB-backed e2e suites do not exercise realtime; the
 * publisher contract is "post-commit, best-effort, never throws", which a
 * resolved no-op satisfies.
 */
export const noopRealtime = {
  resumeParseChanged: resolved,
  applicationChanged: resolved,
  jobIntelligenceChanged: resolved,
  recommendationChanged: resolved,
  userChanged: resolved,
  adminChanged: resolved,
  companyAccessChanged: resolved,
  notificationRecipientsChanged: resolved,
  sessionRevoked: resolved,
  emailVerified: resolved,
  publish: resolved,
} as unknown as DomainRealtimePublisher;

export const noopRunRealtime = {
  runChanged: resolved,
} as unknown as AiRunRealtimeNotifier;
