import { expect, test } from '@playwright/test';
import { installRealtime, json } from './helpers';

for (const variant of [
  { locale: 'en', width: 1440, height: 900, title: 'Email verified', signIn: 'Sign in' },
  { locale: 'vi', width: 390, height: 844, title: null, signIn: null },
] as const) {
  test(`${variant.locale} ${variant.width}px pending login returns to sign-in when verified elsewhere`, async ({
    page,
    context,
  }, testInfo) => {
    await context.addCookies([
      { name: 'NEXT_LOCALE', value: variant.locale, domain: 'localhost', path: '/' },
    ]);
    await page.setViewportSize({ width: variant.width, height: variant.height });
    let sessionRequests = 0;
    await page.route('**/api/**', async (route) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === '/api/auth/login')
        return json(
          route,
          {
            statusCode: 401,
            error: 'Unauthorized',
            message: 'Verify your email before signing in',
            code: 'EMAIL_NOT_VERIFIED',
            verificationWatch: {
              capability: 'c'.repeat(43),
              expiresAt: new Date(Date.now() + 900_000).toISOString(),
            },
          },
          401,
        );
      if (pathname === '/api/auth/me') {
        sessionRequests++;
        return json(route, { message: 'Unauthorized' }, 401);
      }
      if (pathname === '/api/auth/refresh') return json(route, { message: 'Unauthorized' }, 401);
      if (pathname === '/api/auth/dev-accounts') return json(route, []);
      return json(route, { message: 'Unconfigured isolated fixture endpoint' }, 404);
    });
    const rt = await installRealtime(page, { verification: true });
    await page.goto('/login');
    await page.locator('input[type="email"]').fill('pending@example.com');
    await page.locator('input[type="password"]').first().fill('Password123!');
    await page.locator('form button[type="submit"]').click();
    await expect.poll(() => rt.connections()).toBe(1);
    expect(rt.subscribedTopics()).toEqual([]);
    rt.push({ type: 'email-verified' });
    await expect(page.locator('[data-slot="alert"]')).toBeVisible();
    await expect(page.locator('input[type="email"]')).toHaveValue('pending@example.com');
    await expect(page.locator('input[type="password"]').first()).toHaveValue('');
    expect(page.url()).toContain('/login');
    expect(sessionRequests).toBe(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
    await page.screenshot({
      path: testInfo.outputPath(`verified-${variant.locale}.png`),
      fullPage: true,
    });
  });
}
