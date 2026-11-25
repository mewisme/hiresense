import {
  EmailBadge,
  EmailButton,
  EmailHeading,
  EmailInfoBlock,
  EmailLayout,
  EmailText,
} from '../components';
import { emailCopy, type EmailLocale } from '../email-copy';

export interface ProcessingFailedEmailProps {
  locale: EmailLocale;
  subject: string;
  homeUrl: string;
  ctaUrl: string;
  errorCode: string;
}

export function ProcessingFailedEmail({
  locale,
  subject,
  homeUrl,
  ctaUrl,
  errorCode,
}: ProcessingFailedEmailProps) {
  const copy = emailCopy[locale].processingFailed;
  return (
    <EmailLayout
      locale={locale}
      title={subject}
      preview={copy.preview}
      homeUrl={homeUrl}
      audience="admin"
    >
      <EmailHeading variant="title">{copy.heading}</EmailHeading>
      <EmailText style={{ marginBottom: 12 }}>
        <EmailBadge tone="destructive">{copy.badge}</EmailBadge>
      </EmailText>
      <EmailText>{copy.intro}</EmailText>
      <EmailInfoBlock tone="destructive" title={copy.codeTitle}>
        {errorCode}
      </EmailInfoBlock>
      <EmailButton href={ctaUrl} flush>
        {copy.cta}
      </EmailButton>
    </EmailLayout>
  );
}
