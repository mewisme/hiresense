import { createECDH } from 'node:crypto';
import { isIP } from 'node:net';

export type NotificationChannelReason =
  'CONFIG_DISABLED' | 'PUSH_NOT_CONFIGURED' | 'EMAIL_NOT_CONFIGURED' | null;

export interface NotificationChannelCapability {
  requestedEnabled: boolean;
  enabled: boolean;
  reason: NotificationChannelReason;
}

export interface NotificationsConfiguration {
  enabled: boolean;
  push: NotificationChannelCapability & {
    vapidPublicKey: string;
    vapidPrivateKey: string;
    vapidSubject: string;
  };
  email: NotificationChannelCapability;
  worker: {
    concurrency: number;
    reconcileIntervalMs: number;
  };
}

function booleanSetting(env: NodeJS.ProcessEnv, key: string): boolean {
  const value = env[key];
  if (value === undefined) return false;
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`Invalid ${key}: expected true or false`);
}

function integerSetting(
  env: NodeJS.ProcessEnv,
  key: string,
  fallback: number,
  min: number,
  max = Number.MAX_SAFE_INTEGER,
): number {
  const value = env[key];
  if (value === undefined) return fallback;
  if (!/^[0-9]+$/.test(value))
    throw new Error(
      `Invalid ${key}: expected an integer from ${min} to ${max}`,
    );
  const parsed = Number(value);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max)
    throw new Error(
      `Invalid ${key}: expected an integer from ${min} to ${max}`,
    );
  return parsed;
}

function base64UrlBytes(value: string, size: number): Buffer | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64url');
  return bytes.length === size && bytes.toString('base64url') === value
    ? bytes
    : null;
}

function publicHostname(hostname: string): boolean {
  return (
    hostname.includes('.') &&
    !isIP(hostname) &&
    !hostname.startsWith('[') &&
    !/(^|\.)(localhost|local|internal|invalid|test)$/.test(hostname)
  );
}

function validMailbox(value: string): boolean {
  const match = /^[^\s<>@,;:]+@([^\s<>@,;:]+)$/.exec(value);
  return Boolean(match && publicHostname(match[1].toLowerCase()));
}

function validSubject(value: string): boolean {
  if (value.startsWith('mailto:')) return validMailbox(value.slice(7));
  try {
    const url = new URL(value);
    return (
      url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.hash &&
      (!url.port || url.port === '443') &&
      publicHostname(url.hostname)
    );
  } catch {
    return false;
  }
}

function validVapid(
  publicKey: string,
  privateKey: string,
  subject: string,
): boolean {
  const publicBytes = base64UrlBytes(publicKey, 65);
  const privateBytes = base64UrlBytes(privateKey, 32);
  if (
    !publicBytes ||
    publicBytes[0] !== 4 ||
    !privateBytes ||
    !validSubject(subject)
  )
    return false;
  try {
    const curve = createECDH('prime256v1');
    curve.setPrivateKey(privateBytes);
    return curve.getPublicKey().equals(publicBytes);
  } catch {
    return false;
  }
}

function validEmail(env: NodeJS.ProcessEnv): boolean {
  const apiKey = env.BACKEND_EMAIL_RESEND_API_KEY?.trim() ?? '';
  const from = env.BACKEND_EMAIL_FROM?.trim() ?? '';
  const webUrl = env.BACKEND_EMAIL_WEB_PUBLIC_URL?.trim() ?? '';
  if (!/^re_[A-Za-z0-9_-]+$/.test(apiKey) || /[\r\n]/.test(from)) return false;
  const mailbox = /^(?:[^<>]*<([^<>]+)>|([^<>]+))$/.exec(from);
  if (!mailbox || !validMailbox(mailbox[1] ?? mailbox[2])) return false;
  try {
    const url = new URL(webUrl);
    const loopback =
      url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    return (
      (url.protocol === 'https:' || (url.protocol === 'http:' && loopback)) &&
      !url.username &&
      !url.password &&
      !url.hash &&
      !url.search &&
      (loopback || publicHostname(url.hostname))
    );
  } catch {
    return false;
  }
}

function channelCapability(
  enabled: boolean,
  requestedEnabled: boolean,
  configured: boolean,
  missingReason: Exclude<NotificationChannelReason, 'CONFIG_DISABLED' | null>,
): NotificationChannelCapability {
  if (!enabled || !requestedEnabled)
    return { requestedEnabled, enabled: false, reason: 'CONFIG_DISABLED' };
  return {
    requestedEnabled,
    enabled: configured,
    reason: configured ? null : missingReason,
  };
}

export function resolveNotificationsConfig(
  env: NodeJS.ProcessEnv = process.env,
): NotificationsConfiguration {
  const enabled = booleanSetting(env, 'BACKEND_NOTIFICATIONS_ENABLED');
  const pushEnabled = booleanSetting(env, 'BACKEND_PUSH_ENABLED');
  const emailEnabled = booleanSetting(
    env,
    'BACKEND_NOTIFICATIONS_EMAIL_ENABLED',
  );
  const vapidPublicKey = env.BACKEND_PUSH_VAPID_PUBLIC_KEY?.trim() ?? '';
  const vapidPrivateKey = env.BACKEND_PUSH_VAPID_PRIVATE_KEY?.trim() ?? '';
  const vapidSubject = env.BACKEND_PUSH_VAPID_SUBJECT?.trim() ?? '';
  return {
    enabled,
    push: {
      ...channelCapability(
        enabled,
        pushEnabled,
        validVapid(vapidPublicKey, vapidPrivateKey, vapidSubject),
        'PUSH_NOT_CONFIGURED',
      ),
      vapidPublicKey,
      vapidPrivateKey,
      vapidSubject,
    },
    email: channelCapability(
      enabled,
      emailEnabled,
      validEmail(env),
      'EMAIL_NOT_CONFIGURED',
    ),
    worker: {
      concurrency: integerSetting(
        env,
        'WORKER_NOTIFICATIONS_CONCURRENCY',
        10,
        1,
        50,
      ),
      reconcileIntervalMs: integerSetting(
        env,
        'WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS',
        5000,
        1000,
      ),
    },
  };
}

export const notificationsConfig = () => ({
  notifications: resolveNotificationsConfig(),
});
