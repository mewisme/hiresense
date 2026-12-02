import {
  EmailButton,
  EmailHeading,
  EmailLayout,
  EmailLink,
  EmailText,
} from '../components';
import { emailCopy, type EmailLocale } from '../email-copy';

export interface PasswordResetEmailProps {
  locale: EmailLocale;
  homeUrl: string;
  resetUrl: string;
  expiresInMinutes: number;
}

export function PasswordResetEmail({
  locale,
  homeUrl,
  resetUrl,
  expiresInMinutes,
}: PasswordResetEmailProps) {
  const copy = emailCopy[locale].passwordReset;
  return (
    <EmailLayout
      locale={locale}
      title={copy.subject}
      preview={copy.preview}
      homeUrl={homeUrl}
      audience="account"
    >
      <EmailHeading variant="display">{copy.heading}</EmailHeading>
      <EmailText>{copy.intro}</EmailText>
      <EmailButton href={resetUrl}>{copy.cta}</EmailButton>
      <EmailText variant="muted">{copy.expiry(expiresInMinutes)}</EmailText>
      <EmailText variant="small">{copy.fallbackLead}</EmailText>
      <EmailText variant="small">
        <EmailLink href={resetUrl} style={{ wordBreak: 'break-all' }}>
          {resetUrl}
        </EmailLink>
      </EmailText>
      <EmailText variant="small" style={{ marginBottom: 0 }}>
        {copy.security}
      </EmailText>
    </EmailLayout>
  );
}
