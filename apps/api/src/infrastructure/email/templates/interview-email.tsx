import {
  EmailBadge,
  EmailButton,
  EmailCard,
  EmailHeading,
  EmailInfoBlock,
  EmailLayout,
  EmailText,
} from '../components';
import type { NotificationEmailInterview } from '../email-contracts';
import {
  emailCopy,
  type EmailLocale,
  type InterviewVariant,
} from '../email-copy';
import { formatSchedule } from './format-schedule';

export interface InterviewEmailProps {
  locale: EmailLocale;
  variant: InterviewVariant;
  subject: string;
  homeUrl: string;
  ctaUrl: string;
  preferencesUrl: string;
  jobTitle?: string;
  companyName?: string;
  interview?: NotificationEmailInterview;
}

export function InterviewEmail({
  locale,
  variant,
  subject,
  homeUrl,
  ctaUrl,
  preferencesUrl,
  jobTitle,
  companyName,
  interview,
}: InterviewEmailProps) {
  const copy = emailCopy[locale].interview;
  const v = copy[variant];
  const schedule = interview ? formatSchedule(interview, locale) : null;
  return (
    <EmailLayout
      locale={locale}
      title={subject}
      preview={v.intro}
      homeUrl={homeUrl}
      audience="candidate"
      preferencesUrl={preferencesUrl}
    >
      <EmailHeading variant="display">{v.heading}</EmailHeading>
      <EmailText>{v.intro}</EmailText>
      <EmailCard>
        <EmailHeading
          variant="section"
          style={{ marginBottom: companyName ? 4 : 12 }}
        >
          {jobTitle ?? copy.positionFallback}
        </EmailHeading>
        {companyName ? (
          <EmailText variant="muted" style={{ marginBottom: 12 }}>
            {companyName}
          </EmailText>
        ) : null}
        <EmailText style={{ marginBottom: 0 }}>
          <EmailBadge tone={v.tone}>{v.status}</EmailBadge>
        </EmailText>
      </EmailCard>
      {schedule ? (
        <EmailInfoBlock tone={v.tone} title={copy.scheduleTitle}>
          {`${schedule.date}\n${schedule.time}\n${copy.timezoneLabel}: ${schedule.timezone}`}
        </EmailInfoBlock>
      ) : null}
      <EmailButton href={ctaUrl} flush>
        {copy.cta}
      </EmailButton>
    </EmailLayout>
  );
}
