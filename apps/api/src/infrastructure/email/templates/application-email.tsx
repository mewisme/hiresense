import {
  EmailBadge,
  EmailButton,
  EmailCard,
  EmailHeading,
  EmailInfoBlock,
  EmailLayout,
  EmailText,
} from '../components';
import {
  emailCopy,
  type ApplicationVariant,
  type EmailLocale,
} from '../email-copy';

export interface ApplicationEmailProps {
  locale: EmailLocale;
  variant: ApplicationVariant;
  subject: string;
  homeUrl: string;
  ctaUrl: string;
  preferencesUrl: string;
  jobTitle?: string;
  companyName?: string;
  rejectionReason?: string;
}

export function ApplicationEmail({
  locale,
  variant,
  subject,
  homeUrl,
  ctaUrl,
  preferencesUrl,
  jobTitle,
  companyName,
  rejectionReason,
}: ApplicationEmailProps) {
  const copy = emailCopy[locale].application;
  const v = copy[variant];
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
      {variant === 'rejected' && rejectionReason ? (
        <EmailInfoBlock title={copy.feedbackTitle}>
          {rejectionReason}
        </EmailInfoBlock>
      ) : null}
      <EmailButton href={ctaUrl} flush>
        {copy.cta}
      </EmailButton>
    </EmailLayout>
  );
}
