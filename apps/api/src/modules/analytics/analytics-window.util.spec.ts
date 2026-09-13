import { resolveRecruiterAnalyticsWindow } from './analytics-window.util';

describe('resolveRecruiterAnalyticsWindow', () => {
  it('starts at local midnight for the inclusive calendar-day window', () => {
    const window = resolveRecruiterAnalyticsWindow(
      new Date('2026-09-13T06:25:00.000Z'),
      7,
      'Asia/Bangkok',
    );
    expect(window.startAt.toISOString()).toBe('2026-09-06T17:00:00.000Z');
    expect(window.endAt.toISOString()).toBe('2026-09-13T06:25:00.000Z');
  });

  it('resolves timezone offset across daylight-saving boundaries', () => {
    const window = resolveRecruiterAnalyticsWindow(
      new Date('2026-03-10T16:00:00.000Z'),
      7,
      'America/New_York',
    );
    expect(window.startAt.toISOString()).toBe('2026-03-04T05:00:00.000Z');
  });
});
