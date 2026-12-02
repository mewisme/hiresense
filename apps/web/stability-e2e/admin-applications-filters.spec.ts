import { expect, test } from '@playwright/test';

const stages = [
  ['APPLIED', 'Applied', 'Đã ứng tuyển'],
  ['SCREENING', 'Screening', 'Sàng lọc'],
  ['SHORTLISTED', 'Shortlisted', 'Danh sách ngắn'],
  ['INTERVIEW', 'Interview', 'Phỏng vấn'],
  ['OFFER', 'Offer', 'Đề nghị'],
  ['HIRED', 'Hired', 'Đã tuyển'],
  ['REJECTED', 'Rejected', 'Từ chối'],
  ['WITHDRAWN', 'Withdrawn', 'Đã rút'],
] as const;

for (const variant of [
  { locale: 'en', width: 1440, height: 900 },
  { locale: 'vi', width: 390, height: 844 },
] as const) {
  test(`admin stage codes compose, reset pages and clear in ${variant.locale} ${variant.width}px`, async ({
    page,
    context,
  }, testInfo) => {
    await page.setViewportSize({ width: variant.width, height: variant.height });
    await context.addCookies([
      { name: 'NEXT_LOCALE', value: variant.locale, domain: 'localhost', path: '/' },
    ]);
    const latest: { query: URLSearchParams | null } = { query: null };
    await page.route('**/api/**', async (route) => {
      const url = new URL(route.request().url());
      if (url.pathname === '/api/auth/me') {
        await route.fulfill({
          json: {
            user: {
              id: 'Admin0000001',
              email: 'admin@stability.invalid',
              roles: ['ADMIN'],
              workspaces: ['candidate', 'recruiter', 'admin'],
              avatarUrl: null,
            },
            sessionId: 'Session00001',
          },
        });
        return;
      }
      if (url.pathname === '/api/admin/applications') {
        latest.query = url.searchParams;
        const stageCode = latest.query.get('stageCode') ?? 'APPLIED';
        expect(latest.query.has('stageId')).toBe(false);
        const stage = stages.find(([code]) => code === stageCode);
        expect(stage).toBeDefined();
        const currentPage = Number(latest.query.get('page') ?? '1');
        await route.fulfill({
          json: {
            items: [
              {
                id: 'Apply0000001',
                source: 'DIRECT',
                appliedAt: '2026-11-13T08:00:00Z',
                withdrawnAt: null,
                createdAt: '2026-11-13T08:00:00Z',
                candidateProfile: {
                  id: 'Candidate001',
                  fullName: `Candidate ${stageCode} page ${currentPage}`,
                  user: { email: 'candidate@stability.invalid' },
                },
                currentStage: {
                  id: 'Stage0000001',
                  code: stageCode,
                  name: stage?.[1],
                  isTerminal: false,
                },
                job: {
                  id: 'Job000000001',
                  slug: 'backend-developer',
                  company: { id: 'Company00001', name: 'Stability Company' },
                },
                jobVersion: { id: 'Version00001', versionNo: 1, title: 'Stability Backend Role' },
                currentMatchRun: null,
              },
            ],
            pagination: { page: currentPage, limit: 20, total: 40, totalPages: 2 },
          },
        });
        return;
      }
      // Fail closed: no private request can reach a running API.
      await route.fulfill({
        status: 404,
        json: { message: 'Unconfigured isolated fixture endpoint' },
      });
    });
    await page.goto('/admin/applications');
    await expect(page.getByText('Candidate APPLIED page 1')).toBeVisible();
    await page
      .getByRole('textbox', {
        name: variant.locale === 'en' ? 'Company ID' : 'ID công ty',
        exact: true,
      })
      .fill('Company00001');
    await page
      .getByRole('textbox', {
        name: variant.locale === 'en' ? 'Job ID' : 'ID công việc',
        exact: true,
      })
      .fill('Job000000001');
    await page
      .getByRole('textbox', { name: variant.locale === 'en' ? 'Search' : 'Tìm kiếm', exact: true })
      .fill('Alice');
    await page
      .getByRole('button', { name: variant.locale === 'en' ? 'Apply' : 'Áp dụng', exact: true })
      .click();
    await expect.poll(() => latest.query?.get('q')).toBe('Alice');
    for (const [code, english, vietnamese] of stages) {
      await page
        .getByRole('button', { name: variant.locale === 'en' ? 'Next' : 'Tiếp', exact: true })
        .click();
      await expect.poll(() => latest.query?.get('page')).toBe('2');
      // The initially selected stage must change to trigger its reset assertion.
      if (code === 'APPLIED')
        await page
          .getByRole('button', {
            name: variant.locale === 'en' ? 'Screening' : 'Sàng lọc',
            exact: true,
          })
          .click();
      await page
        .getByRole('button', { name: variant.locale === 'en' ? english : vietnamese, exact: true })
        .click();
      await expect(page.getByText(`Candidate ${code} page 1`)).toBeVisible();
      expect(latest.query?.get('stageCode')).toBe(code);
      expect(latest.query?.get('page')).toBe('1');
      expect(latest.query?.get('companyId')).toBe('Company00001');
      expect(latest.query?.get('jobId')).toBe('Job000000001');
      expect(latest.query?.get('q')).toBe('Alice');
    }
    await page.screenshot({
      path: testInfo.outputPath(`admin-stage-filters-${variant.locale}.png`),
      fullPage: true,
    });
    await page
      .getByRole('button', {
        name: variant.locale === 'en' ? 'Clear filters' : 'Xóa bộ lọc',
        exact: true,
      })
      .click();
    await expect(page.getByText('Candidate APPLIED page 1')).toBeVisible();
    expect(latest.query?.has('stageCode')).toBe(false);
    expect(latest.query?.has('companyId')).toBe(false);
    expect(latest.query?.has('jobId')).toBe(false);
    expect(latest.query?.has('q')).toBe(false);
    expect(latest.query?.get('page')).toBe('1');
    await expect(
      page.getByRole('textbox', {
        name: variant.locale === 'en' ? 'Search' : 'Tìm kiếm',
        exact: true,
      }),
    ).toHaveValue('');
  });
}
