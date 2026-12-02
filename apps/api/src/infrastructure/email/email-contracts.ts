import type {
  NotificationEventType,
  NotificationLocale,
} from '@hiresense/types';
import { z } from 'zod';

export interface RenderedEmail {
  subject: string;
  html: string;
  text: string;
}

export interface VerificationEmailInput {
  locale: NotificationLocale;
  baseUrl: string;
  verificationUrl: string;
  expiresInHours: number;
}

export interface PasswordResetEmailInput {
  locale: NotificationLocale;
  baseUrl: string;
  resetUrl: string;
  expiresInMinutes: number;
}

export interface NotificationEmailInterview {
  startsAt: Date;
  endsAt: Date;
  timezone: string;
}

export interface NotificationEmailRenderInput {
  locale: NotificationLocale;
  type: NotificationEventType;
  jobTitle?: string | null;
  companyName?: string | null;
  stageCode?: string | null;
  rejectionReason?: string | null;
  errorCode?: string | null;
  interview?: NotificationEmailInterview | null;
  targetPath: string;
  baseUrl: string;
}

export type EmailTemplateErrorCode =
  'EMAIL_TEMPLATE_INPUT_INVALID' | 'EMAIL_TEMPLATE_RENDER_FAILED';

/**
 * Sanitized, non-retryable failure. It never carries input, URLs, tokens or the
 * original cause, so it is safe to persist as a delivery error code.
 */
export class EmailTemplateError extends Error {
  readonly retryable = false;

  constructor(readonly code: EmailTemplateErrorCode) {
    super(code);
    this.name = 'EmailTemplateError';
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Parse an absolute web origin: HTTPS, or HTTP on loopback; no credentials. */
export function parseBaseUrl(value: string): URL | null {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  const secure = url.protocol === 'https:';
  const loopback = url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname);
  if (!secure && !loopback) return null;
  if (url.username || url.password) return null;
  return url;
}

/** Resolve an app-relative path against the base; null when it could escape. */
export function resolveAppPath(path: string, base: URL): URL | null {
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\'))
    return null;
  let url: URL;
  try {
    url = new URL(path, base);
  } catch {
    return null;
  }
  return url.origin === base.origin ? url : null;
}

const locale = z.enum(['vi', 'en']);

const baseUrl = z.string().refine((v) => parseBaseUrl(v) !== null);

/** Blank strings are treated as absent so templates never render empty blocks. */
const optionalText = z
  .string()
  .nullish()
  .transform((v) => {
    const trimmed = v?.trim();
    return trimmed ? trimmed : undefined;
  });

const timezone = z.string().refine((v) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: v });
    return true;
  } catch {
    return false;
  }
});

const interview = z
  .object({
    startsAt: z.date().refine((d) => !Number.isNaN(d.getTime())),
    endsAt: z.date().refine((d) => !Number.isNaN(d.getTime())),
    timezone,
  })
  .refine((v) => v.endsAt > v.startsAt);

/** A link inside an email must share the base origin and carry no credentials. */
function refineSameOriginLink(
  baseUrlValue: string,
  linkValue: string,
  path: string,
  ctx: z.RefinementCtx,
) {
  const base = parseBaseUrl(baseUrlValue);
  let target: URL | null = null;
  try {
    target = new URL(linkValue);
  } catch {
    target = null;
  }
  if (
    !base ||
    !target ||
    target.origin !== base.origin ||
    target.username ||
    target.password
  ) {
    ctx.addIssue({ code: 'custom', path: [path], message: 'invalid' });
  }
}

export const verificationEmailSchema = z
  .object({
    locale,
    baseUrl,
    verificationUrl: z.string(),
    expiresInHours: z.number().int().positive(),
  })
  .superRefine((value, ctx) =>
    refineSameOriginLink(
      value.baseUrl,
      value.verificationUrl,
      'verificationUrl',
      ctx,
    ),
  );

export const passwordResetEmailSchema = z
  .object({
    locale,
    baseUrl,
    resetUrl: z.string(),
    expiresInMinutes: z.number().int().positive(),
  })
  .superRefine((value, ctx) =>
    refineSameOriginLink(value.baseUrl, value.resetUrl, 'resetUrl', ctx),
  );

export const EMAILABLE_NOTIFICATION_TYPES = [
  'APPLICATION_SUBMITTED',
  'APPLICATION_WITHDRAWN',
  'APPLICATION_STAGE_CHANGED',
  'INTERVIEW_CREATED',
  'INTERVIEW_RESCHEDULED',
  'INTERVIEW_CANCELLED',
  'PROCESSING_FAILED',
] as const satisfies readonly NotificationEventType[];

export const EMAILABLE_STAGES = ['OFFER', 'HIRED', 'REJECTED'] as const;

export const notificationEmailSchema = z
  .object({
    locale,
    type: z.enum(EMAILABLE_NOTIFICATION_TYPES),
    jobTitle: optionalText,
    companyName: optionalText,
    stageCode: optionalText,
    rejectionReason: optionalText,
    errorCode: optionalText,
    interview: interview.nullish().transform((v) => v ?? undefined),
    targetPath: z.string(),
    baseUrl,
  })
  .superRefine((value, ctx) => {
    const base = parseBaseUrl(value.baseUrl);
    if (!base || !resolveAppPath(value.targetPath, base)) {
      ctx.addIssue({
        code: 'custom',
        path: ['targetPath'],
        message: 'invalid',
      });
    }
    if (
      value.type === 'APPLICATION_STAGE_CHANGED' &&
      !(EMAILABLE_STAGES as readonly string[]).includes(value.stageCode ?? '')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['stageCode'],
        message: 'unsupported',
      });
    }
  });

export type ParsedNotificationEmail = z.output<typeof notificationEmailSchema>;
export type ParsedVerificationEmail = z.output<typeof verificationEmailSchema>;
