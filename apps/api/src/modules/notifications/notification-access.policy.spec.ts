import { describe, expect, it } from '@jest/globals';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  NotificationAccessPolicy,
  type VisibleNotification,
} from './notification-access.policy';

const NOW = new Date('2026-11-27T10:00:00.000Z');
const FUTURE = new Date('2026-11-28T10:00:00.000Z');

function row(
  type: string,
  overrides: {
    application?: { withdrawnAt: Date | null; isTerminal: boolean };
    interview?: { status: string; endsAt: Date; scheduleRevision: number };
  } = {},
): VisibleNotification {
  const application = overrides.application ?? {
    withdrawnAt: null,
    isTerminal: false,
  };
  return {
    event: {
      type,
      payload: { scheduleRevision: 1 },
      application: {
        publicId: 'application-1',
        withdrawnAt: application.withdrawnAt,
        currentStage: { isTerminal: application.isTerminal },
        jobVersion: { title: 'Backend' },
      },
      interview: {
        publicId: 'interview-1',
        scheduleRevision: 1,
        status: 'SCHEDULED',
        startsAt: FUTURE,
        endsAt: FUTURE,
        timezone: 'UTC',
        ...overrides.interview,
      },
    },
  } as unknown as VisibleNotification;
}

describe('NotificationAccessPolicy.externalSourceCurrent', () => {
  const policy = new NotificationAccessPolicy({} as unknown as PrismaService);

  it('keeps live notices for an open application with a scheduled interview', () => {
    expect(policy.externalSourceCurrent(row('INTERVIEW_CREATED'), NOW)).toBe(
      true,
    );
  });

  it.each([
    ['withdrawn', { withdrawnAt: NOW, isTerminal: false }],
    ['terminal', { withdrawnAt: null, isTerminal: true }],
  ])(
    'drops live interview notices of a %s application, even with a legacy scheduled interview',
    (_name, application) => {
      for (const type of [
        'INTERVIEW_CREATED',
        'INTERVIEW_RESCHEDULED',
        'INTERVIEW_CONFIRMED',
      ])
        expect(
          policy.externalSourceCurrent(row(type, { application }), NOW),
        ).toBe(false);
    },
  );

  it('still sends a valid cancellation notice for a closed application', () => {
    expect(
      policy.externalSourceCurrent(
        row('INTERVIEW_CANCELLED', {
          application: { withdrawnAt: NOW, isTerminal: true },
          interview: {
            status: 'CANCELLED',
            endsAt: FUTURE,
            scheduleRevision: 1,
          },
        }),
        NOW,
      ),
    ).toBe(true);
  });

  it('drops a cancellation notice whose interview is not cancelled', () => {
    expect(policy.externalSourceCurrent(row('INTERVIEW_CANCELLED'), NOW)).toBe(
      false,
    );
  });
});
