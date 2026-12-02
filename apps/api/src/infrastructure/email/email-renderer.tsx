import { render, toPlainText } from 'react-email';
import type { ReactElement } from 'react';
import { MSO_BOUNDARY_ATTRIBUTE } from './components/email-layout';
import {
  EmailTemplateError,
  notificationEmailSchema,
  parseBaseUrl,
  passwordResetEmailSchema,
  resolveAppPath,
  verificationEmailSchema,
  type NotificationEmailRenderInput,
  type ParsedNotificationEmail,
  type PasswordResetEmailInput,
  type RenderedEmail,
  type VerificationEmailInput,
} from './email-contracts';
import {
  emailCopy,
  subjectWithJob,
  type ApplicationVariant,
  type InterviewVariant,
} from './email-copy';
import { emailTheme } from './theme/email-theme';
import { ApplicationEmail } from './templates/application-email';
import { InterviewEmail } from './templates/interview-email';
import { PasswordResetEmail } from './templates/password-reset-email';
import { ProcessingFailedEmail } from './templates/processing-failed-email';
import { VerificationEmail } from './templates/verification-email';

const PREFERENCES_PATH = '/candidate/settings#notifications';
const FALLBACK_ERROR_CODE = 'FAILED';

const MSO_START = `<span ${MSO_BOUNDARY_ATTRIBUTE}="start"></span>`;
const MSO_END = `<span ${MSO_BOUNDARY_ATTRIBUTE}="end"></span>`;
const MSO_OPEN = `<!--[if mso]><table role="presentation" align="center" width="${emailTheme.width}" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->`;
const MSO_CLOSE = '<!--[if mso]></td></tr></table><![endif]-->';

/** Keep headings (and user-supplied job titles) in their original case. */
const HEADING_SELECTORS = ['h1', 'h2'].map((selector) => ({
  selector,
  options: { uppercase: false },
}));

const singleLine = (value: string) =>
  value.replace(/\s*[\r\n]+\s*/g, ' ').trim();

function replaceOnce(
  html: string,
  marker: string,
  replacement: string,
): string {
  const parts = html.split(marker);
  if (parts.length !== 2) throw new Error('mso boundary');
  return `${parts[0]}${replacement}${parts[1]}`;
}

/** Render once, wrap in the Outlook ghost table, derive text from the same HTML. */
async function renderDocument(
  element: ReactElement,
): Promise<{ html: string; text: string }> {
  const rendered = await render(element);
  const html = replaceOnce(
    replaceOnce(rendered, MSO_START, MSO_OPEN),
    MSO_END,
    MSO_CLOSE,
  );
  return {
    html,
    text: toPlainText(html, { wordwrap: false, selectors: HEADING_SELECTORS }),
  };
}

async function finish(
  subject: string,
  element: ReactElement,
): Promise<RenderedEmail> {
  try {
    const { html, text } = await renderDocument(element);
    return { subject: singleLine(subject), html, text };
  } catch {
    throw new EmailTemplateError('EMAIL_TEMPLATE_RENDER_FAILED');
  }
}

export interface BuiltEmail {
  subject: string;
  element: ReactElement;
}

/** Validate input and build the React tree. Throws EmailTemplateError. */
export function buildVerificationEmail(
  input: VerificationEmailInput,
): BuiltEmail {
  const parsed = verificationEmailSchema.safeParse(input);
  if (!parsed.success)
    throw new EmailTemplateError('EMAIL_TEMPLATE_INPUT_INVALID');
  const { locale, baseUrl, verificationUrl, expiresInHours } = parsed.data;
  return {
    subject: emailCopy[locale].verification.subject,
    element: (
      <VerificationEmail
        locale={locale}
        homeUrl={new URL('/', baseUrl).toString()}
        verificationUrl={verificationUrl}
        expiresInHours={expiresInHours}
      />
    ),
  };
}

export async function renderVerificationEmail(
  input: VerificationEmailInput,
): Promise<RenderedEmail> {
  const built = buildVerificationEmail(input);
  return finish(built.subject, built.element);
}

/** Validate input and build the React tree. Throws EmailTemplateError. */
export function buildPasswordResetEmail(
  input: PasswordResetEmailInput,
): BuiltEmail {
  const parsed = passwordResetEmailSchema.safeParse(input);
  if (!parsed.success)
    throw new EmailTemplateError('EMAIL_TEMPLATE_INPUT_INVALID');
  const { locale, baseUrl, resetUrl, expiresInMinutes } = parsed.data;
  return {
    subject: emailCopy[locale].passwordReset.subject,
    element: (
      <PasswordResetEmail
        locale={locale}
        homeUrl={new URL('/', baseUrl).toString()}
        resetUrl={resetUrl}
        expiresInMinutes={expiresInMinutes}
      />
    ),
  };
}

export async function renderPasswordResetEmail(
  input: PasswordResetEmailInput,
): Promise<RenderedEmail> {
  const built = buildPasswordResetEmail(input);
  return finish(built.subject, built.element);
}

const applicationVariants: Record<string, ApplicationVariant> = {
  APPLICATION_SUBMITTED: 'submitted',
  APPLICATION_WITHDRAWN: 'withdrawn',
  OFFER: 'offer',
  HIRED: 'hired',
  REJECTED: 'rejected',
};

const interviewVariants: Record<string, InterviewVariant> = {
  INTERVIEW_CREATED: 'scheduled',
  INTERVIEW_RESCHEDULED: 'rescheduled',
  INTERVIEW_CANCELLED: 'cancelled',
};

function buildNotification(
  data: ParsedNotificationEmail,
  base: URL,
): BuiltEmail {
  const homeUrl = new URL('/', base).toString();
  const ctaUrl = resolveAppPath(data.targetPath, base)!.toString();
  const preferencesUrl = resolveAppPath(PREFERENCES_PATH, base)!.toString();
  const copy = emailCopy[data.locale];

  if (data.type === 'PROCESSING_FAILED') {
    const errorCode = data.errorCode ?? FALLBACK_ERROR_CODE;
    const subject = copy.processingFailed.subject(errorCode);
    return {
      subject,
      element: (
        <ProcessingFailedEmail
          locale={data.locale}
          subject={subject}
          homeUrl={homeUrl}
          ctaUrl={ctaUrl}
          errorCode={errorCode}
        />
      ),
    };
  }

  const interviewVariant = interviewVariants[data.type];
  if (interviewVariant) {
    const subject = subjectWithJob(
      copy.interview[interviewVariant].subject,
      data.jobTitle,
    );
    return {
      subject,
      element: (
        <InterviewEmail
          locale={data.locale}
          variant={interviewVariant}
          subject={subject}
          homeUrl={homeUrl}
          ctaUrl={ctaUrl}
          preferencesUrl={preferencesUrl}
          jobTitle={data.jobTitle}
          companyName={data.companyName}
          interview={data.interview}
        />
      ),
    };
  }

  const variant =
    applicationVariants[
      data.type === 'APPLICATION_STAGE_CHANGED'
        ? (data.stageCode ?? '')
        : data.type
    ]!;
  const subject = subjectWithJob(
    copy.application[variant].subject,
    data.jobTitle,
  );
  return {
    subject,
    element: (
      <ApplicationEmail
        locale={data.locale}
        variant={variant}
        subject={subject}
        homeUrl={homeUrl}
        ctaUrl={ctaUrl}
        preferencesUrl={preferencesUrl}
        jobTitle={data.jobTitle}
        companyName={data.companyName}
        rejectionReason={
          variant === 'rejected' ? data.rejectionReason : undefined
        }
      />
    ),
  };
}

/** Validate input and build the React tree. Throws EmailTemplateError. */
export function buildNotificationEmail(
  input: NotificationEmailRenderInput,
): BuiltEmail {
  const parsed = notificationEmailSchema.safeParse(input);
  const base = parsed.success ? parseBaseUrl(parsed.data.baseUrl) : null;
  if (!parsed.success || !base)
    throw new EmailTemplateError('EMAIL_TEMPLATE_INPUT_INVALID');
  try {
    return buildNotification(parsed.data, base);
  } catch {
    throw new EmailTemplateError('EMAIL_TEMPLATE_RENDER_FAILED');
  }
}

export async function renderNotificationEmail(
  input: NotificationEmailRenderInput,
): Promise<RenderedEmail> {
  const built = buildNotificationEmail(input);
  return finish(built.subject, built.element);
}
