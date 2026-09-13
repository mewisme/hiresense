export interface RecruiterAnalyticsWindow {
  days: number;
  timezone: string;
  startAt: Date;
  endAt: Date;
}

type CalendarDate = { year: number; month: number; day: number };
type CalendarDateTime = CalendarDate & {
  hour: number;
  minute: number;
  second: number;
};

function parts(date: Date, timezone: string, withTime: boolean) {
  const options: Intl.DateTimeFormatOptions = {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    ...(withTime
      ? {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hourCycle: 'h23' as const,
        }
      : {}),
  };
  return Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', options)
      .formatToParts(date)
      .filter((item) => item.type !== 'literal')
      .map((item) => [item.type, Number(item.value)]),
  ) as Record<string, number>;
}

function localDate(date: Date, timezone: string): CalendarDate {
  const value = parts(date, timezone, false);
  return { year: value.year!, month: value.month!, day: value.day! };
}

function localDateTime(date: Date, timezone: string): CalendarDateTime {
  const value = parts(date, timezone, true);
  return {
    year: value.year!,
    month: value.month!,
    day: value.day!,
    hour: value.hour!,
    minute: value.minute!,
    second: value.second!,
  };
}

function shiftDate(value: CalendarDate, days: number): CalendarDate {
  const shifted = new Date(
    Date.UTC(value.year, value.month - 1, value.day + days),
  );
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
  };
}

function localMidnightToUtc(value: CalendarDate, timezone: string) {
  const desired = Date.UTC(value.year, value.month - 1, value.day, 0, 0, 0);
  let instant = desired;
  for (let i = 0; i < 3; i += 1) {
    const actual = localDateTime(new Date(instant), timezone);
    const represented = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second,
    );
    const delta = desired - represented;
    if (delta === 0) break;
    instant += delta;
  }
  return new Date(instant);
}

export function resolveRecruiterAnalyticsWindow(
  now: Date,
  days: number,
  timezone: string,
): RecruiterAnalyticsWindow {
  const today = localDate(now, timezone);
  return {
    days,
    timezone,
    startAt: localMidnightToUtc(shiftDate(today, -(days - 1)), timezone),
    endAt: now,
  };
}
