import { expect, test, type Page, type Route } from '@playwright/test';
import fixture from './fixtures/candidate-cv.json' with { type: 'json' };
import { installRealtime, json } from './helpers';

const resume = fixture.resumes[0]!;
const resumeId = resume.id;
const versionId = resume.currentVersionId ?? resume.currentVersion.id;
const latestPath = `/api/resumes/${resumeId}/versions/${versionId}/parse-runs/latest`;
const profilePath = `/api/resumes/${resumeId}/versions/${versionId}/profile`;

interface State {
  run: typeof fixture.latest;
  profileReads: number;
  headline: string;
}

async function installRest(page: Page): Promise<State> {
  const state: State = { run: fixture.latest, profileReads: 0, headline: 'Full-stack developer' };
  await page.route('**/api/**', async (route: Route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/auth/me')
      return json(route, { user: fixture.me, sessionId: 'Session00001' });
    if (pathname === '/api/candidates/me') return json(route, fixture.candidate);
    if (pathname === '/api/resumes') return json(route, fixture.resumes);
    if (pathname === latestPath) return json(route, state.run);
    if (pathname === profilePath) {
      state.profileReads++;
      const profile = structuredClone(fixture.profile) as typeof fixture.profile & {
        profile: { personal: { headline: { value: string } } };
      };
      profile.profile.personal.headline.value = state.headline;
      return json(route, profile);
    }
    if (pathname === '/api/notifications') return json(route, fixture.notifications);
    if (pathname.startsWith('/api/notifications'))
      return json(route, { items: [], unreadTotal: 0 });
    return json(route, { message: 'Unconfigured isolated fixture endpoint' }, 404);
  });
  return state;
}

for (const variant of [
  {
    locale: 'en',
    width: 1440,
    height: 900,
    show: 'View profile',
    edit: 'Edit',
    cancel: 'Cancel',
    headline: 'Headline',
  },
  {
    locale: 'vi',
    width: 390,
    height: 844,
    show: 'Xem hồ sơ',
    edit: 'Chỉnh sửa',
    cancel: 'Hủy',
    headline: 'Chức danh',
  },
] as const) {
  test(`${variant.locale} ${variant.width}px CV editor draft survives a re-analysis (pending -> succeeded)`, async ({
    page,
    context,
  }, testInfo) => {
    await context.addCookies([
      { name: 'NEXT_LOCALE', value: variant.locale, domain: 'localhost', path: '/' },
    ]);
    await page.setViewportSize({ width: variant.width, height: variant.height });
    const state = await installRest(page);
    const rt = await installRealtime(page);
    await page.goto('/candidate/resumes');
    await expect.poll(() => rt.subscribedTopics()).toContain('me');

    await page.getByRole('button', { name: variant.show, exact: true }).first().click();
    await page.getByRole('button', { name: variant.edit, exact: true }).first().click();
    const field = page.getByRole('textbox', { name: variant.headline, exact: true });
    await field.fill('Draft headline kept');

    // The Processing filter pill always exists; the card's status badge adds a second match.
    const processing = () => page.getByText(/^(Processing|Đang xử lý)$/).count();
    const baseline = await processing();

    // Re-analysis starts: the extracted-profile panel must stay mounted with the editor.
    state.run = {
      ...fixture.latest,
      id: 'RunNew000001',
      status: 'PROCESSING',
    } as typeof fixture.latest;
    rt.invalidate('me', 'resume-analysis', resumeId);
    await expect.poll(processing).toBe(baseline + 1);
    await expect(field).toHaveValue('Draft headline kept');

    // Re-analysis succeeds with a changed profile: still deferred while editing.
    state.run = {
      ...fixture.latest,
      id: 'RunNew000001',
      status: 'SUCCEEDED',
    } as typeof fixture.latest;
    state.headline = 'Headline from the new run';
    rt.invalidate('me', 'resume-analysis', resumeId);
    await expect.poll(processing).toBe(baseline);
    await expect(field).toHaveValue('Draft headline kept');
    await page.screenshot({
      path: testInfo.outputPath(`cv-draft-${variant.locale}.png`),
      fullPage: true,
    });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);

    // Cancel ends editing: the new snapshot is applied.
    await page.getByRole('button', { name: variant.cancel, exact: true }).first().click();
    await expect(page.getByText('Headline from the new run')).toBeVisible();
    expect(state.profileReads).toBeGreaterThan(1);
  });
}
