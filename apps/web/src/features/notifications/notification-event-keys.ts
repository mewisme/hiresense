import type { NotificationEventType } from '@hiresense/types';

// Typed message keys for the `notifications` namespace; a new event type fails compilation
// until its label key is added here and in both locale catalogs.
export const NOTIFICATION_EVENT_KEYS = {
  APPLICATION_SUBMITTED: 'events.APPLICATION_SUBMITTED',
  APPLICATION_WITHDRAWN: 'events.APPLICATION_WITHDRAWN',
  APPLICATION_STAGE_CHANGED: 'events.APPLICATION_STAGE_CHANGED',
  INTERVIEW_CREATED: 'events.INTERVIEW_CREATED',
  INTERVIEW_RESCHEDULED: 'events.INTERVIEW_RESCHEDULED',
  INTERVIEW_CANCELLED: 'events.INTERVIEW_CANCELLED',
  INTERVIEW_CONFIRMED: 'events.INTERVIEW_CONFIRMED',
  PROCESSING_FAILED: 'events.PROCESSING_FAILED',
  RECRUITER_ACCESS_REQUESTED: 'events.RECRUITER_ACCESS_REQUESTED',
  RECRUITER_ACCESS_DECIDED: 'events.RECRUITER_ACCESS_DECIDED',
  COMPANY_OWNER_CHANGED: 'events.COMPANY_OWNER_CHANGED',
} as const satisfies Record<NotificationEventType, `events.${NotificationEventType}`>;

/** Rejections get their own label; the event type stays APPLICATION_STAGE_CHANGED. */
export function notificationEventKey(item: {
  type: NotificationEventType;
  messageParams: Record<string, unknown>;
}) {
  return item.type === 'APPLICATION_STAGE_CHANGED' && item.messageParams.stageCode === 'REJECTED'
    ? ('events.APPLICATION_REJECTED' as const)
    : NOTIFICATION_EVENT_KEYS[item.type];
}
