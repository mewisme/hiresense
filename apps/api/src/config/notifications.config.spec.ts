import { createECDH } from 'node:crypto';
import { emailConfig } from './email.config';
import { resolveNotificationsConfig } from './notifications.config';

function configuredEnvironment(): NodeJS.ProcessEnv {
  const curve = createECDH('prime256v1');
  curve.setPrivateKey(Buffer.alloc(32, 1));
  return {
    BACKEND_NOTIFICATIONS_ENABLED: 'true',
    BACKEND_PUSH_ENABLED: 'true',
    BACKEND_PUSH_VAPID_PUBLIC_KEY: curve.getPublicKey().toString('base64url'),
    BACKEND_PUSH_VAPID_PRIVATE_KEY: curve.getPrivateKey().toString('base64url'),
    BACKEND_PUSH_VAPID_SUBJECT: 'mailto:operations@hiresense.example',
    BACKEND_NOTIFICATIONS_EMAIL_ENABLED: 'true',
    BACKEND_EMAIL_RESEND_API_KEY: 're_test_only',
    BACKEND_EMAIL_FROM: 'HireSense <notifications@hiresense.example>',
    BACKEND_EMAIL_WEB_PUBLIC_URL: 'https://hiresense.example',
  };
}

describe('notifications configuration', () => {
  it('defaults to deliberately disabled channels and bounded worker defaults', () => {
    const config = resolveNotificationsConfig({});
    expect(config.enabled).toBe(false);
    expect(config.push).toMatchObject({
      enabled: false,
      reason: 'CONFIG_DISABLED',
    });
    expect(config.email).toEqual({
      requestedEnabled: false,
      enabled: false,
      reason: 'CONFIG_DISABLED',
    });
    expect(config.worker).toEqual({
      concurrency: 10,
      reconcileIntervalMs: 5000,
    });
  });

  it.each([
    'BACKEND_NOTIFICATIONS_ENABLED',
    'BACKEND_PUSH_ENABLED',
    'BACKEND_NOTIFICATIONS_EMAIL_ENABLED',
  ])('strictly parses %s without echoing the input', (key) => {
    for (const value of ['', 'TRUE', '1', ' true ', 'not-a-boolean']) {
      expect(() => resolveNotificationsConfig({ [key]: value })).toThrow(
        `Invalid ${key}: expected true or false`,
      );
    }
  });

  it.each(['0', '51', '-1', '1.5', '1e1', '', ' 10 ', 'Infinity'])(
    'rejects invalid worker concurrency %p',
    (value) => {
      expect(() =>
        resolveNotificationsConfig({ WORKER_NOTIFICATIONS_CONCURRENCY: value }),
      ).toThrow('Invalid WORKER_NOTIFICATIONS_CONCURRENCY');
    },
  );

  it.each(['999', '-1', '1.5', '1e3', '', '9007199254740992'])(
    'rejects invalid reconcile interval %p',
    (value) => {
      expect(() =>
        resolveNotificationsConfig({
          WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS: value,
        }),
      ).toThrow('Invalid WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS');
    },
  );

  it('accepts worker boundaries', () => {
    expect(
      resolveNotificationsConfig({
        WORKER_NOTIFICATIONS_CONCURRENCY: '1',
        WORKER_NOTIFICATIONS_RECONCILE_INTERVAL_MS: '1000',
      }).worker,
    ).toEqual({ concurrency: 1, reconcileIntervalMs: 1000 });
    expect(
      resolveNotificationsConfig({ WORKER_NOTIFICATIONS_CONCURRENCY: '50' })
        .worker.concurrency,
    ).toBe(50);
  });

  it('enables only channels with valid credentials and an enabled master flag', () => {
    const env = configuredEnvironment();
    expect(resolveNotificationsConfig(env).push).toMatchObject({
      enabled: true,
      reason: null,
    });
    expect(resolveNotificationsConfig(env).email).toMatchObject({
      enabled: true,
      reason: null,
    });
    const disabled = resolveNotificationsConfig({
      ...env,
      BACKEND_NOTIFICATIONS_ENABLED: 'false',
    });
    expect(disabled.push).toMatchObject({
      enabled: false,
      reason: 'CONFIG_DISABLED',
    });
    expect(disabled.email).toMatchObject({
      enabled: false,
      reason: 'CONFIG_DISABLED',
    });
  });

  it('leaves in-app enabled with explicit channel reasons when credentials are absent', () => {
    const config = resolveNotificationsConfig({
      BACKEND_NOTIFICATIONS_ENABLED: 'true',
      BACKEND_PUSH_ENABLED: 'true',
      BACKEND_NOTIFICATIONS_EMAIL_ENABLED: 'true',
    });
    expect(config.enabled).toBe(true);
    expect(config.push).toMatchObject({
      enabled: false,
      reason: 'PUSH_NOT_CONFIGURED',
    });
    expect(config.email).toMatchObject({
      enabled: false,
      reason: 'EMAIL_NOT_CONFIGURED',
    });
  });

  it.each([
    ['BACKEND_PUSH_VAPID_PUBLIC_KEY', Buffer.alloc(64).toString('base64url')],
    ['BACKEND_PUSH_VAPID_PUBLIC_KEY', Buffer.alloc(65).toString('base64url')],
    ['BACKEND_PUSH_VAPID_PUBLIC_KEY', 'not+base64url/'],
    ['BACKEND_PUSH_VAPID_PRIVATE_KEY', Buffer.alloc(31).toString('base64url')],
    ['BACKEND_PUSH_VAPID_PRIVATE_KEY', Buffer.alloc(32).toString('base64url')],
    [
      'BACKEND_PUSH_VAPID_PRIVATE_KEY',
      Buffer.alloc(32, 2).toString('base64url'),
    ],
    ['BACKEND_PUSH_VAPID_SUBJECT', 'http://hiresense.example'],
    ['BACKEND_PUSH_VAPID_SUBJECT', 'https://localhost'],
    ['BACKEND_PUSH_VAPID_SUBJECT', 'https://127.0.0.1'],
    ['BACKEND_PUSH_VAPID_SUBJECT', 'https://user:secret@hiresense.example'],
    ['BACKEND_PUSH_VAPID_SUBJECT', 'mailto:operations@localhost'],
    ['BACKEND_PUSH_VAPID_SUBJECT', 'mailto:not-an-email'],
  ])('disables push for invalid %s without disabling in-app', (key, value) => {
    const config = resolveNotificationsConfig({
      ...configuredEnvironment(),
      [key]: value,
    });
    expect(config.enabled).toBe(true);
    expect(config.push).toMatchObject({
      enabled: false,
      reason: 'PUSH_NOT_CONFIGURED',
    });
    expect(config.email.enabled).toBe(true);
  });

  it('accepts a public HTTPS VAPID contact URL', () => {
    expect(
      resolveNotificationsConfig({
        ...configuredEnvironment(),
        BACKEND_PUSH_VAPID_SUBJECT: 'https://hiresense.example/contact',
      }).push.enabled,
    ).toBe(true);
  });

  it.each([
    ['BACKEND_EMAIL_RESEND_API_KEY', 'not-a-resend-key'],
    ['BACKEND_EMAIL_FROM', 'not-an-email'],
    ['BACKEND_EMAIL_FROM', 'HireSense <notifications@localhost>'],
    [
      'BACKEND_EMAIL_FROM',
      'HireSense <notifications@hiresense.example>\r\nBcc: injected@example.com',
    ],
    ['BACKEND_EMAIL_WEB_PUBLIC_URL', 'not-a-url'],
    ['BACKEND_EMAIL_WEB_PUBLIC_URL', 'http://hiresense.example'],
    ['BACKEND_EMAIL_WEB_PUBLIC_URL', 'https://user:secret@hiresense.example'],
  ])(
    'disables business email for invalid %s, not push or in-app',
    (key, value) => {
      const config = resolveNotificationsConfig({
        ...configuredEnvironment(),
        [key]: value,
      });
      expect(config.enabled).toBe(true);
      expect(config.email).toMatchObject({
        enabled: false,
        reason: 'EMAIL_NOT_CONFIGURED',
      });
      expect(config.push.enabled).toBe(true);
    },
  );

  it('permits the local HTTP web origin used by isolated QA', () => {
    expect(
      resolveNotificationsConfig({
        ...configuredEnvironment(),
        BACKEND_EMAIL_WEB_PUBLIC_URL: 'http://localhost:3300',
      }).email.enabled,
    ).toBe(true);
  });

  it('does not gate the existing authentication email configuration on business flags', () => {
    const previous = process.env;
    try {
      process.env = {
        ...configuredEnvironment(),
        BACKEND_NOTIFICATIONS_ENABLED: 'false',
        BACKEND_NOTIFICATIONS_EMAIL_ENABLED: 'false',
        API_EMAIL_VERIFICATION_TTL_HOURS: '48',
      };
      expect(emailConfig().email).toEqual({
        resendApiKey: 're_test_only',
        from: 'HireSense <notifications@hiresense.example>',
        publicWebUrl: 'https://hiresense.example',
        verificationTtlHours: 48,
      });
    } finally {
      process.env = previous;
    }
  });
});
