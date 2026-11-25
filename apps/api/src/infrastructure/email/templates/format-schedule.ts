import type { NotificationEmailInterview } from '../email-contracts';
import type { EmailLocale } from '../email-copy';

const intlLocale: Record<EmailLocale, string> = { vi: 'vi-VN', en: 'en-US' };

/** Format an interview window in the interview's own time zone. */
export function formatSchedule(
  interview: NotificationEmailInterview,
  locale: EmailLocale,
): { date: string; time: string; timezone: string } {
  const common = { timeZone: interview.timezone } as const;
  const date = new Intl.DateTimeFormat(intlLocale[locale], {
    ...common,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  }).format(interview.startsAt);
  const clock = new Intl.DateTimeFormat(intlLocale[locale], {
    ...common,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return {
    date,
    time: `${clock.format(interview.startsAt)} – ${clock.format(interview.endsAt)}`,
    timezone: interview.timezone,
  };
}
