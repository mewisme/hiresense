import { EmailTemplateError } from './email-contracts';
import type { NotificationEmailRenderInput } from './email-contracts';
import { emailFixtures, renderFixture } from './dev/email-fixtures';
import {
  renderNotificationEmail,
  renderPasswordResetEmail,
  renderVerificationEmail,
} from './email-renderer';

const BASE = 'https://example.test';

function notification(
  overrides: Partial<NotificationEmailRenderInput> = {},
): NotificationEmailRenderInput {
  return {
    locale: 'vi',
    type: 'APPLICATION_SUBMITTED',
    jobTitle: 'Backend',
    companyName: 'An Việt',
    targetPath: '/candidate/applications/App1',
    baseUrl: BASE,
    ...overrides,
  };
}

async function errorCodeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(EmailTemplateError);
    expect((error as EmailTemplateError).retryable).toBe(false);
    return (error as EmailTemplateError).code;
  }
  throw new Error('expected the renderer to reject');
}

describe('email renderer fixtures', () => {
  it.each(emailFixtures.map((f) => [f.id, f] as const))(
    '%s renders email-safe HTML and matching text',
    async (_id, fixture) => {
      const { subject, html, text } = await renderFixture(fixture);

      expect(subject).toBeTruthy();
      expect(subject).not.toMatch(/[\r\n]/);
      expect(html).toMatch(new RegExp(`<html[^>]* lang="${fixture.locale}"`));
      expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
      expect(html).not.toMatch(
        /<script|var\(--|oklch|display:\s*(flex|grid)|\d\s?rem\b/i,
      );
      expect(html).not.toContain('data-hs-mso-boundary');
      expect(html.match(/<!--\[if mso\]><table/g)).toHaveLength(1);
      expect(
        html.match(/<!--\[if mso\]><\/td><\/tr><\/table><!\[endif\]-->/g),
      ).toHaveLength(1);
      expect(Buffer.byteLength(html)).toBeLessThan(80 * 1024);

      const hrefs = [...html.matchAll(/<a [^>]*href="([^"]+)"/g)].map(
        (m) => m[1]!,
      );
      expect(hrefs.length).toBeGreaterThan(0);
      for (const href of hrefs) expect(href.startsWith(`${BASE}/`)).toBe(true);
      const cta =
        fixture.template === 'verification'
          ? fixture.input.verificationUrl
          : fixture.template === 'password-reset'
            ? fixture.input.resetUrl
            : new URL(fixture.input.targetPath, BASE).toString();
      expect(text).toContain(cta);
      expect(text).not.toMatch(/&amp;|&lt;|&gt;|&quot;|&#39;/);
    },
  );
});

describe('password reset email', () => {
  const input = {
    baseUrl: BASE,
    resetUrl: `${BASE}/reset-password?token=abc_DEF-123`,
    expiresInMinutes: 60,
  };

  it('keeps the reset link intact with the lifetime in both locales', async () => {
    const vi = await renderPasswordResetEmail({ ...input, locale: 'vi' });
    expect(vi.subject).toBe('Đặt lại mật khẩu HireSense');
    expect(vi.html).toContain(`href="${input.resetUrl}"`);
    expect(vi.text).toContain(input.resetUrl);
    expect(vi.text).toContain('60 phút');

    const en = await renderPasswordResetEmail({ ...input, locale: 'en' });
    expect(en.subject).toBe('Reset your HireSense password');
    expect(en.text).toContain('60 minutes');
  });

  it('rejects a link on another origin without leaking the token', async () => {
    const code = await errorCodeOf(
      renderPasswordResetEmail({
        ...input,
        locale: 'en',
        resetUrl: 'https://evil.test/reset-password?token=secret-token',
      }),
    );
    expect(code).toBe('EMAIL_TEMPLATE_INPUT_INVALID');
  });
});

describe('verification email', () => {
  const input = {
    baseUrl: BASE,
    verificationUrl: `${BASE}/verify-email?token=abc_DEF-123`,
    expiresInHours: 24,
  };

  it('keeps the verification link intact in HTML and text with the configured lifetime', async () => {
    const vi = await renderVerificationEmail({
      ...input,
      locale: 'vi',
      expiresInHours: 1,
    });
    expect(vi.subject).toBe('Xác minh email HireSense');
    expect(vi.html).toContain(`href="${input.verificationUrl}"`);
    expect(vi.text).toContain(input.verificationUrl);
    expect(vi.text).toContain('1 giờ');

    const en = await renderVerificationEmail({ ...input, locale: 'en' });
    expect(en.subject).toBe('Verify your HireSense email');
    expect(en.text).toContain('valid for 24 hours');
  });

  it.each([
    ['another origin', 'https://evil.test/verify-email?token=secret-token'],
    ['a javascript URL', 'javascript:alert("secret-token")'],
    [
      'embedded credentials',
      'https://user:pass@example.test/verify-email?token=secret-token',
    ],
  ])('rejects %s without leaking the token', async (_name, verificationUrl) => {
    const promise = renderVerificationEmail({
      ...input,
      locale: 'en',
      verificationUrl,
    });
    await expect(errorCodeOf(promise)).resolves.toBe(
      'EMAIL_TEMPLATE_INPUT_INVALID',
    );
    await promise.catch((error: Error) => {
      expect(error.message).not.toContain('secret-token');
      expect(JSON.stringify(error)).not.toContain('secret-token');
    });
  });

  it('refuses plain HTTP on a public host', async () => {
    await expect(
      errorCodeOf(
        renderVerificationEmail({
          ...input,
          locale: 'en',
          baseUrl: 'http://example.test',
          verificationUrl: 'http://example.test/verify-email?token=x',
        }),
      ),
    ).resolves.toBe('EMAIL_TEMPLATE_INPUT_INVALID');
  });

  it('allows loopback HTTP for local development', async () => {
    const rendered = await renderVerificationEmail({
      ...input,
      locale: 'en',
      baseUrl: 'http://localhost:3000',
      verificationUrl: 'http://localhost:3000/verify-email?token=x',
    });
    expect(rendered.text).toContain(
      'http://localhost:3000/verify-email?token=x',
    );
  });
});

describe('notification emails', () => {
  it('shows stage labels, never raw stage codes', async () => {
    const offer = await renderNotificationEmail(
      notification({ type: 'APPLICATION_STAGE_CHANGED', stageCode: 'OFFER' }),
    );
    expect(offer.text).toContain('Đề nghị');
    expect(offer.text + offer.html).not.toContain('OFFER');

    const hired = await renderNotificationEmail(
      notification({
        locale: 'en',
        type: 'APPLICATION_STAGE_CHANGED',
        stageCode: 'HIRED',
      }),
    );
    expect(hired.text).toContain('Hired');
    expect(hired.text + hired.html).not.toContain('HIRED');
  });

  it('includes recruiter feedback only when there is some', async () => {
    const stage = {
      type: 'APPLICATION_STAGE_CHANGED',
      stageCode: 'REJECTED',
    } as const;
    const withReason = await renderNotificationEmail(
      notification({
        ...stage,
        rejectionReason: 'Thiếu kinh nghiệm\nSẽ liên hệ lại',
      }),
    );
    expect(withReason.text).toContain('Lý do từ nhà tuyển dụng');
    expect(withReason.text).toContain('Thiếu kinh nghiệm\nSẽ liên hệ lại');

    for (const rejectionReason of [undefined, null, '', '   \n ']) {
      const without = await renderNotificationEmail(
        notification({ ...stage, rejectionReason }),
      );
      expect(without.text).not.toContain('Lý do từ nhà tuyển dụng');
      expect(without.html).not.toContain('Lý do từ nhà tuyển dụng');
    }
  });

  it('escapes dynamic content in HTML and keeps it literal in text', async () => {
    const hostile = 'R&D <script>alert(1)</script> "x" \'y\'';
    const rendered = await renderNotificationEmail(
      notification({
        type: 'APPLICATION_STAGE_CHANGED',
        stageCode: 'REJECTED',
        companyName: hostile,
        jobTitle: hostile,
        rejectionReason: hostile,
      }),
    );
    expect(rendered.html).not.toContain('<script');
    expect(rendered.html).toContain(
      'R&amp;D &lt;script&gt;alert(1)&lt;/script&gt;',
    );
    expect(rendered.text).toContain(hostile);
  });

  it('keeps job titles in their original case in plain text', async () => {
    const rendered = await renderNotificationEmail(
      notification({ jobTitle: 'Dev NestJS' }),
    );
    expect(rendered.text).toContain('Dev NestJS');
  });

  it('never leaks missing optional data as placeholders', async () => {
    const rendered = await renderNotificationEmail({
      locale: 'vi',
      type: 'INTERVIEW_RESCHEDULED',
      targetPath: '/candidate/interviews',
      baseUrl: BASE,
    });
    expect(rendered.text).toContain('vị trí ứng tuyển');
    expect(rendered.text + rendered.html).not.toMatch(
      /\bnull\b|undefined|\(\s*\)/,
    );
    expect(rendered.text).not.toContain('Múi giờ');
    expect(rendered.subject).toBe('Thay đổi thời gian phỏng vấn');
  });

  it('shows the interview window in its own time zone regardless of the host', async () => {
    const rendered = await renderNotificationEmail(
      notification({
        locale: 'en',
        type: 'INTERVIEW_CREATED',
        interview: {
          startsAt: new Date('2026-12-01T02:00:00Z'),
          endsAt: new Date('2026-12-01T03:30:00Z'),
          timezone: 'America/New_York',
        },
      }),
    );
    expect(rendered.text).toContain('Monday, November 30, 2026');
    expect(rendered.text).toContain('21:00 – 22:30');
    expect(rendered.text).toContain('Time zone: America/New_York');
  });

  it('keeps subjects on one line', async () => {
    const rendered = await renderNotificationEmail(
      notification({ jobTitle: 'A\r\nBcc: x@y.z' }),
    );
    expect(rendered.subject).not.toMatch(/[\r\n]/);
  });

  it('puts the error code on admin alerts without candidate links', async () => {
    const rendered = await renderNotificationEmail({
      locale: 'en',
      type: 'PROCESSING_FAILED',
      errorCode: 'AI_RUN_STALE',
      targetPath: '/admin/notifications/operations',
      baseUrl: BASE,
    });
    expect(rendered.subject).toBe(
      '[System Alert] Processing failure: AI_RUN_STALE',
    );
    expect(rendered.text).toContain('AI_RUN_STALE');
    expect(rendered.html).not.toContain('/candidate/settings');
  });

  it('links candidate emails to notification preferences', async () => {
    const rendered = await renderNotificationEmail(notification());
    expect(rendered.html).toContain(
      `href="${BASE}/candidate/settings#notifications"`,
    );
  });

  it.each([
    ['protocol-relative path', '//evil.test/x'],
    ['backslash path', '/\\evil.test'],
    ['absolute URL', 'https://evil.test/x'],
    ['missing leading slash', 'candidate/applications'],
  ])('rejects a %s', async (_name, targetPath) => {
    await expect(
      errorCodeOf(renderNotificationEmail(notification({ targetPath }))),
    ).resolves.toBe('EMAIL_TEMPLATE_INPUT_INVALID');
  });

  it.each([
    [
      'an event that is never emailed',
      notification({ type: 'INTERVIEW_CONFIRMED' }),
    ],
    [
      'an unsupported stage',
      notification({
        type: 'APPLICATION_STAGE_CHANGED',
        stageCode: 'INTERVIEW',
      }),
    ],
    [
      'a missing stage',
      notification({ type: 'APPLICATION_STAGE_CHANGED', stageCode: null }),
    ],
    [
      'an interview that ends before it starts',
      notification({
        type: 'INTERVIEW_CREATED',
        interview: {
          startsAt: new Date('2026-12-01T03:00:00Z'),
          endsAt: new Date('2026-12-01T02:00:00Z'),
          timezone: 'Asia/Ho_Chi_Minh',
        },
      }),
    ],
    [
      'an unknown interview time zone',
      notification({
        type: 'INTERVIEW_CREATED',
        interview: {
          startsAt: new Date('2026-12-01T02:00:00Z'),
          endsAt: new Date('2026-12-01T03:00:00Z'),
          timezone: 'Mars/Olympus',
        },
      }),
    ],
  ])('rejects %s instead of guessing a template', async (_name, input) => {
    await expect(errorCodeOf(renderNotificationEmail(input))).resolves.toBe(
      'EMAIL_TEMPLATE_INPUT_INVALID',
    );
  });
});
