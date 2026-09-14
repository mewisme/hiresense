import { expect, test } from '@playwright/test';

const LOCALE_COOKIE = 'NEXT_LOCALE';
const LOGIN_URL = '/login?returnTo=%2Fjobs';

test('defaults to Vietnamese when locale cookie is missing', async ({ context, page }) => {
  await context.clearCookies();
  await page.goto(LOGIN_URL);
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fjobs$/);
});

test('uses English when locale cookie is en without changing the route', async ({
  context,
  page,
}) => {
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: 'http://localhost:3000' }]);
  await page.goto(LOGIN_URL);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fjobs$/);
});

test('falls back to Vietnamese for an invalid locale cookie', async ({ context, page }) => {
  await context.addCookies([
    { name: LOCALE_COOKIE, value: 'invalid', url: 'http://localhost:3000' },
  ]);
  await page.goto(LOGIN_URL);
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
});
