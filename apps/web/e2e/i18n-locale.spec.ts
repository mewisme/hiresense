import { expect, test } from '@playwright/test';

const LOCALE_COOKIE = 'NEXT_LOCALE';
const LOGIN_URL = '/login?returnTo=%2Fjobs';

test('defaults to Vietnamese when locale cookie is missing', async ({ context, page }) => {
  await context.clearCookies();
  await page.goto(LOGIN_URL);
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
  await expect(page.getByRole('heading', { name: 'Vào HireSense' })).toBeVisible();
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fjobs$/);
});

test('uses English when locale cookie is en without changing the route', async ({
  context,
  page,
}) => {
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: 'http://localhost:3000' }]);
  await page.goto(LOGIN_URL);
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Open HireSense' })).toBeVisible();
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fjobs$/);
});

test('falls back to Vietnamese for an invalid locale cookie', async ({ context, page }) => {
  await context.addCookies([
    { name: LOCALE_COOKIE, value: 'invalid', url: 'http://localhost:3000' },
  ]);
  await page.goto(LOGIN_URL);
  await expect(page.locator('html')).toHaveAttribute('lang', 'vi');
});

test('switches locale from auth UI without changing the route and persists it', async ({
  context,
  page,
}) => {
  await context.clearCookies();
  await page.goto(LOGIN_URL);
  await page.getByRole('button', { name: 'Ngôn ngữ' }).click();
  await page.getByRole('menuitem', { name: 'English' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  await expect(page.getByRole('heading', { name: 'Open HireSense' })).toBeVisible();
  await expect(page).toHaveURL(/\/login\?returnTo=%2Fjobs$/);
  await page.reload();
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

test('localizes public metadata from the same cookie locale', async ({ context, page }) => {
  await context.clearCookies();
  await page.goto('/jobs');
  await expect(page).toHaveTitle('Việc làm | HireSense');
  await context.addCookies([{ name: LOCALE_COOKIE, value: 'en', url: 'http://localhost:3000' }]);
  await page.reload();
  await expect(page).toHaveTitle('Jobs | HireSense');
});
