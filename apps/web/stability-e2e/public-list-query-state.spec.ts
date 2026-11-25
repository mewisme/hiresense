import { randomUUID } from 'node:crypto';
import { expect, test, type Page } from '@playwright/test';

const cases = [
  {
    path: '/jobs',
    api: '/api/jobs',
    alpha: 'Alpha Backend Engineer',
    beta: 'Beta Data Analyst',
    labels: { en: 'Search jobs', vi: 'Tìm kiếm việc làm' },
    errors: { en: 'Unable to load jobs', vi: 'Không thể tải việc làm' },
    count: { en: '1 published jobs', vi: '1 việc làm đã đăng' },
  },
  {
    path: '/companies',
    api: '/api/public/companies',
    alpha: 'Alpha Stability Company',
    beta: 'Beta Stability Company',
    labels: { en: 'Search companies', vi: 'Tìm kiếm công ty' },
    errors: { en: 'Unable to load companies', vi: 'Không thể tải danh sách công ty' },
    count: { en: '1 companies with active jobs', vi: '1 công ty có việc làm đang tuyển' },
  },
] as const;

async function search(page: Page, label: string, query: string) {
  const input = page.getByRole('textbox', { name: label, exact: true });
  await input.fill(query);
  await input.press('Enter');
  await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(query || null);
}

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
]) {
  for (const locale of ['en', 'vi'] as const) {
    test.describe(`${viewport.width}px ${locale}`, () => {
      test.use({ viewport });
      test.beforeEach(async ({ context, baseURL }) => {
        await context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL! }]);
      });

      for (const entry of cases) {
        test(`${entry.path} restores SSR A after B success, pending and failure`, async ({
          page,
        }, testInfo) => {
          const clientRequests: string[] = [];
          page.on('request', (request) => {
            if (new URL(request.url()).pathname === entry.api) clientRequests.push(request.url());
          });
          await page.goto(`${entry.path}?q=Alpha`);
          const alpha = page.getByRole('link', { name: new RegExp(entry.alpha) });
          const beta = page.getByRole('link', { name: new RegExp(entry.beta) });
          await expect(alpha).toBeVisible();
          // The hydrated client uses the same canonical key as the real server page.
          await expect(
            page.getByRole('textbox', { name: entry.labels[locale], exact: true }),
          ).toHaveValue('Alpha');
          expect(clientRequests).toEqual([]);

          await search(page, entry.labels[locale], 'Beta');
          await expect(beta).toBeVisible();
          await expect(alpha).toHaveCount(0);
          await search(page, entry.labels[locale], 'Alpha');
          await expect(alpha).toBeVisible();
          await expect(beta).toHaveCount(0);
          await expect(page.getByText(entry.count[locale], { exact: true })).toBeVisible();

          for (const lateStatus of [200, 503]) {
            const { promise: observedRequest, resolve: observed } = Promise.withResolvers<void>();
            const { promise: pending, resolve: release } = Promise.withResolvers<void>();
            await page.route(`**${entry.api}?**`, async (route) => {
              if (new URL(route.request().url()).searchParams.get('q') !== 'Beta') {
                await route.continue();
                return;
              }
              const response = lateStatus === 200 ? await route.fetch() : null;
              observed();
              await pending;
              if (response) await route.fulfill({ response });
              else
                await route.fulfill({
                  status: lateStatus,
                  json: { message: 'Controlled late error' },
                });
            });
            try {
              await search(page, entry.labels[locale], 'Beta');
              await observedRequest;
              await expect(alpha).toHaveCount(0);
              await expect(beta).toHaveCount(0);
              await search(page, entry.labels[locale], 'Alpha');
              await expect(alpha).toBeVisible();
            } finally {
              release();
            }
            await page.unrouteAll({ behavior: 'wait' });
            await expect(alpha).toBeVisible();
            await expect(beta).toHaveCount(0);
            await expect(page.getByText(entry.errors[locale], { exact: true })).toHaveCount(0);
          }

          await page.route(`**${entry.api}?**`, async (route) => {
            await route.fulfill({ status: 503, json: { message: 'Controlled error' } });
          });
          await search(page, entry.labels[locale], 'Beta');
          await expect(page.getByText(entry.errors[locale], { exact: true }).first()).toBeVisible();
          await search(page, entry.labels[locale], 'Alpha');
          await expect(alpha).toBeVisible();
          await expect(page.getByText(entry.errors[locale], { exact: true })).toHaveCount(0);
          await expect(page.getByText(entry.count[locale], { exact: true })).toBeVisible();
          await expect(page.getByRole('navigation', { name: /pagination/i })).toHaveCount(0);
          await page.screenshot({ path: testInfo.outputPath('restored-ssr.png'), fullPage: true });
        });

        test(`${entry.path} canonical repeated filters and SSR-null fallback remain live`, async ({
          page,
        }, testInfo) => {
          const requests: URL[] = [];
          page.on('request', (request) => {
            const url = new URL(request.url());
            if (url.pathname === entry.api) requests.push(url);
          });
          const zero =
            entry.path === '/jobs'
              ? 'salaryMin=0&experienceMinMonths=0'
              : 'sizeMin=0&minActiveJobs=0';
          await page.goto(
            `${entry.path}?${zero}&industryId=Industry0001&industryId=Industry0002&industryId=Industry0001&q=%20Alpha%20`,
          );
          await expect(page.getByRole('link', { name: new RegExp(entry.alpha) })).toBeVisible();
          await expect(
            page.getByRole('textbox', { name: entry.labels[locale], exact: true }),
          ).toHaveValue(' Alpha ');
          expect(requests).toEqual([]);
          await search(page, entry.labels[locale], 'Beta');
          await expect(page.getByRole('link', { name: new RegExp(entry.beta) })).toBeVisible();
          const request = requests.at(-1)!;
          expect(request.searchParams.getAll('industryId')).toEqual([
            'Industry0001',
            'Industry0002',
            'Industry0001',
          ]);
          expect(request.searchParams.get(entry.path === '/jobs' ? 'salaryMin' : 'sizeMin')).toBe(
            '0',
          );
          expect([...request.searchParams.keys()].filter((key) => key !== 'limit')).toEqual(
            [...request.searchParams.keys()].filter((key) => key !== 'limit').sort(),
          );
          const beforeReorder = requests.length;
          await page.evaluate(() => {
            const params = new URLSearchParams(location.search);
            const entries = [...params.entries()];
            const groups = [...new Set(entries.map(([key]) => key))].sort().reverse();
            const reordered = new URLSearchParams();
            for (const key of groups)
              for (const value of params.getAll(key)) reordered.append(key, value);
            history.pushState(null, '', `${location.pathname}?${reordered}`);
          });
          await expect(page.getByRole('link', { name: new RegExp(entry.beta) })).toBeVisible();
          expect(requests).toHaveLength(beforeReorder);

          await page.goto(`${entry.path}?q=ssr-null-${randomUUID()}`);
          await expect(page.getByRole('link', { name: new RegExp(entry.alpha) })).toBeVisible();
          await expect(page.getByRole('link', { name: new RegExp(entry.beta) })).toBeVisible();
          await search(page, entry.labels[locale], 'Beta');
          await expect(page.getByRole('link', { name: new RegExp(entry.beta) })).toBeVisible();
          await expect(page.getByRole('link', { name: new RegExp(entry.alpha) })).toHaveCount(0);
          await expect(page.getByText(entry.count[locale], { exact: true })).toBeVisible();
          await search(page, entry.labels[locale], '');
          await expect(page.getByRole('link', { name: new RegExp(entry.alpha) })).toBeVisible();
          await expect(page.getByRole('link', { name: new RegExp(entry.beta) })).toBeVisible();
          await page.screenshot({
            path: testInfo.outputPath('ssr-null-recovered.png'),
            fullPage: true,
          });
        });
      }
    });
  }
}
