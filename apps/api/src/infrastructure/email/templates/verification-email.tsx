import {
  EmailButton,
  EmailHeading,
  EmailLayout,
  EmailLink,
  EmailText,
} from '../components';
import { emailCopy, type EmailLocale } from '../email-copy';

export interface VerificationEmailProps {
  locale: EmailLocale;
  homeUrl: string;
  verificationUrl: string;
  expiresInHours: number;
}

export function VerificationEmail({
  locale,
  homeUrl,
  verificationUrl,
  expiresInHours,
}: VerificationEmailProps) {
  const copy = emailCopy[locale].verification;
  return (
    <EmailLayout
      locale={locale}
      title={copy.subject}
      preview={copy.preview}
      homeUrl={homeUrl}
      audience="verification"
    >
      <EmailHeading variant="display">{copy.heading}</EmailHeading>
      <EmailText>{copy.intro}</EmailText>
      <EmailButton href={verificationUrl}>{copy.cta}</EmailButton>
      <EmailText variant="muted">{copy.expiry(expiresInHours)}</EmailText>
      <EmailText variant="small">{copy.fallbackLead}</EmailText>
      <EmailText variant="small">
        <EmailLink href={verificationUrl} style={{ wordBreak: 'break-all' }}>
          {verificationUrl}
        </EmailLink>
      </EmailText>
      <EmailText variant="small" style={{ marginBottom: 0 }}>
        {copy.security}
      </EmailText>
    </EmailLayout>
  );
}
