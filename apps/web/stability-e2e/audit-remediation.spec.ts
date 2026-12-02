import { readFileSync } from 'node:fs';
import type { NotificationItem } from '@hiresense/types';
import path from 'node:path';
import { expect, test, type BrowserContext, type Page, type Route } from '@playwright/test';

/**
 * Browser coverage for the audit remediation on the web surfaces. Server fetches use the isolated
 * stability upstream (public-stability-upstream.mjs); private APIs are served by context.route
 * fixtures that fail closed for every unconfigured endpoint, so nothing reaches a live backend.
 */

type Locale = 'en' | 'vi';

const timestamp = '2026-11-13T08:00:00.000Z';
const applicationId = 'Apply0000001';
const resumeId = 'Resume000001';
const versionId = 'ResumeVer001';
const candidateUser = {
  id: 'Candidate001',
  email: 'candidate@stability.invalid',
  avatarUrl: null,
  roles: ['CANDIDATE'],
  workspaces: ['candidate'],
};
const candidateSessionId = 'Session00001';

const catalogs: Record<Locale, unknown> = {
  en: JSON.parse(readFileSync(path.join(process.cwd(), 'src/i18n/messages/en.json'), 'utf8')),
  vi: JSON.parse(readFileSync(path.join(process.cwd(), 'src/i18n/messages/vi.json'), 'utf8')),
};

function msg(locale: Locale, key: string, values: Record<string, string | number> = {}): string {
  let node: unknown = catalogs[locale];
  for (const part of key.split('.')) {
    node = (node as Record<string, unknown> | undefined)?.[part];
  }
  if (typeof node !== 'string') throw new Error(`Missing ${locale} message ${key}`);
  return Object.entries(values).reduce(
    (text, [name, value]) => text.replace(`{${name}}`, String(value)),
    node,
  );
}

async function json(
  route: Route,
  body: unknown,
  status = 200,
  headers: Record<string, string> = {},
) {
  await route.fulfill({
    status,
    contentType: 'application/json',
    headers,
    body: JSON.stringify(body),
  });
}

interface Gate {
  promise: Promise<void>;
  release: () => void;
}

function gate(): Gate {
  const { promise, resolve } = Promise.withResolvers<void>();
  return { promise, release: resolve };
}

function notification(id: string, readAt: string | null = null): NotificationItem {
  return {
    id,
    workspace: 'candidate',
    type: 'APPLICATION_STAGE_CHANGED',
    createdAt: timestamp,
    readAt,
    company: null,
    job: null,
    messageKey: 'application.stage',
    messageParams: {},
  };
}

function notificationsResponse(items: NotificationItem[]) {
  const unread = items.filter((item) => item.readAt === null).length;
  return {
    items,
    pagination: { page: 1, limit: 20, total: items.length, totalPages: 1 },
    unreadTotal: unread,
    unreadByWorkspace: { candidate: unread, recruiter: 0, admin: 0 },
    asOf: timestamp,
  };
}

/** Serves a signed-in candidate session; `handle` may answer any other private endpoint. */
async function installCandidateApi(
  context: BrowserContext,
  handle: (route: Route, url: URL) => Promise<boolean>,
  counters = { me: 0 },
  meStatus: { value: number } = { value: 200 },
) {
  await context.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/api/auth/me') {
      counters.me++;
      if (meStatus.value !== 200)
        return json(route, { message: 'PRIVATE_BACKEND_DIAGNOSTIC' }, meStatus.value);
      return json(route, { user: candidateUser, sessionId: candidateSessionId });
    }
    if (await handle(route, url)) return;
    return json(route, { message: 'Unconfigured isolated fixture endpoint' }, 404);
  });
  return counters;
}

const variants = [
  { locale: 'en', width: 1440, height: 900 },
  { locale: 'vi', width: 390, height: 844 },
] as const;

for (const variant of variants) {
  const { locale } = variant;
  const m = (key: string, values?: Record<string, string | number>) => msg(locale, key, values);

  test.describe(`${locale} ${variant.width}px audit remediation`, () => {
    test.use({ viewport: { width: variant.width, height: variant.height } });
    test.beforeEach(async ({ context, baseURL }) => {
      await context.addCookies([{ name: 'NEXT_LOCALE', value: locale, url: baseURL! }]);
    });

    // ------------------------------------------------------------------ public detail pages
    test.describe('public detail server fetch', () => {
      test('missing job is a framework not-found with noindex; crawlers get a real 404', async ({
        page,
        request,
      }, testInfo) => {
        await page.goto('/jobs/MissingJob0001');
        await expect(page.getByText(m('errors.notFoundTitle'), { exact: true })).toBeVisible();
        await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
        await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);
        await page.screenshot({
          path: testInfo.outputPath(`job-not-found-${locale}.png`),
          fullPage: true,
        });

        // Crawlers receive non-streamed responses, so the framework can set the real status.
        const crawler = await request.get('/jobs/MissingJob0001', {
          headers: { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        });
        expect(crawler.status()).toBe(404);
        const missingCompany = await request.get('/companies/MissingCompany01', {
          headers: { 'user-agent': 'Googlebot/2.1 (+http://www.google.com/bot.html)' },
        });
        expect(missingCompany.status()).toBe(404);
      });

      test('upstream outage is never reported as not found and recovers through the client', async ({
        page,
      }, testInfo) => {
        // Server fetch fails once, then the client fallback succeeds.
        await page.goto('/jobs/OutageOnce0001');
        await expect(page.getByRole('heading', { name: 'Alpha Backend Engineer' })).toBeVisible();
        await expect(
          page.getByText(m('public.jobDetail.jobNotFound'), { exact: true }),
        ).toHaveCount(0);
        // No JSON-LD is emitted for a failed server read.
        await expect(page.locator('script[type="application/ld+json"]')).toHaveCount(0);

        // Persistent outage: retryable unavailable state, never "not found".
        await page.goto('/jobs/OutageAlways0001');
        await expect(
          page.getByText(m('public.jobDetail.unableLoadJob'), { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: m('common.retry'), exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText(m('public.jobDetail.jobNotFound'), { exact: true }),
        ).toHaveCount(0);
        await expect(page.locator('body')).not.toContainText('PRIVATE_UPSTREAM_DIAGNOSTIC');
        await page.screenshot({
          path: testInfo.outputPath(`job-outage-${locale}.png`),
          fullPage: true,
        });

        await page.goto('/companies/OutageAlways0001');
        await expect(
          page.getByText(m('public.companyDetail.unableLoadCompany'), { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', { name: m('common.retry'), exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText(m('public.companyDetail.companyNotFound'), { exact: true }),
        ).toHaveCount(0);
      });

      test('successful server fetch emits JobPosting and Organization JSON-LD', async ({
        page,
      }) => {
        await page.goto('/jobs/Job000000001');
        await expect(page.getByRole('heading', { name: 'Alpha Backend Engineer' })).toBeVisible();
        const jobLd = JSON.parse(
          (await page.locator('script[type="application/ld+json"]').first().textContent()) ?? '{}',
        );
        expect(jobLd['@type']).toBe('JobPosting');
        expect(jobLd.title).toBe('Alpha Backend Engineer');

        await page.goto('/companies/Company00001');
        await expect(page.getByRole('heading', { name: 'Alpha Stability Company' })).toBeVisible();
        const companyLd = JSON.parse(
          (await page.locator('script[type="application/ld+json"]').first().textContent()) ?? '{}',
        );
        expect(companyLd['@type']).toBe('Organization');
      });
    });

    // ------------------------------------------------------------------ workspace gate
    test.describe('workspace gate', () => {
      test('same-workspace navigation keeps the shell mounted and does not revalidate per click', async ({
        page,
        context,
      }, testInfo) => {
        const counters = await installCandidateApi(context, async (route, url) => {
          if (url.pathname === '/api/notifications')
            return (
              await json(route, notificationsResponse([notification('Notif00000001')])),
              true
            );
          return false;
        });
        await page.goto('/candidate/notifications');
        const header = page.locator('header').first();
        await expect(header).toBeVisible();
        await expect(
          page.getByText(m('notifications.events.APPLICATION_STAGE_CHANGED')).first(),
        ).toBeVisible();
        await header.evaluate((node) => node.setAttribute('data-stability-keep', '1'));
        const afterFirstLoad = counters.me;
        expect(afterFirstLoad).toBeGreaterThan(0);

        const applicationsLink = page
          .getByRole('link', { name: m('appShell.applications'), exact: true })
          .first();
        // On narrow viewports the navigation lives in an off-canvas sidebar that is not mounted until opened.
        if ((await applicationsLink.count()) === 0) {
          await page
            .getByRole('button', { name: m('common.toggleSidebar'), exact: true })
            .first()
            .click();
        }
        await applicationsLink.click();
        await expect(page).toHaveURL(/\/candidate\/applications$/);
        await expect(page.locator('header').first()).toHaveAttribute('data-stability-keep', '1');
        expect(counters.me).toBe(afterFirstLoad);
        await page.screenshot({
          path: testInfo.outputPath(`gate-navigation-${locale}.png`),
          fullPage: true,
        });
      });

      test('an unavailable identity check offers retry instead of redirecting to login', async ({
        page,
        context,
      }) => {
        const meStatus = { value: 503 };
        await installCandidateApi(
          context,
          async (route, url) => {
            if (url.pathname === '/api/notifications')
              return (
                await json(route, notificationsResponse([notification('Notif00000001')])),
                true
              );
            return false;
          },
          { me: 0 },
          meStatus,
        );
        await page.goto('/candidate/notifications');
        await expect(
          page.getByText(m('appShell.workspaceUnavailable'), { exact: true }),
        ).toBeVisible();
        await expect(page).not.toHaveURL(/\/login/);
        await expect(page.locator('body')).not.toContainText('PRIVATE_BACKEND_DIAGNOSTIC');
        meStatus.value = 200;
        await page.getByRole('button', { name: m('common.retry'), exact: true }).click();
        await expect(
          page.getByText(m('notifications.events.APPLICATION_STAGE_CHANGED')).first(),
        ).toBeVisible();
        await expect(page).toHaveURL(/\/candidate\/notifications$/);
      });
    });

    // ------------------------------------------------------------------ refresh races
    test.describe('refresh rotation', () => {
      interface AuthModel {
        currentRefresh: string;
        used: Set<string>;
        validAccess: Set<string>;
        counter: number;
        refreshCalls: number;
        wins: number;
        conflicts: number;
        meCalls: number;
        meUnavailable: boolean;
        hold: Gate | null;
        sessionId: string;
        user: typeof candidateUser;
        readAllAttempts: Array<string | null>;
        readAllOk: number;
        beforeWrite: (() => void) | null;
      }

      function createAuthModel(initialRefresh: string): AuthModel {
        return {
          currentRefresh: initialRefresh,
          used: new Set<string>(),
          validAccess: new Set<string>(),
          counter: 1,
          refreshCalls: 0,
          wins: 0,
          conflicts: 0,
          meCalls: 0,
          meUnavailable: false,
          hold: null,
          sessionId: candidateSessionId,
          user: candidateUser,
          readAllAttempts: [],
          readAllOk: 0,
          beforeWrite: null,
        };
      }

      async function installAuthModel(context: BrowserContext, baseURL: string, model: AuthModel) {
        const cookieValue = async (name: string) =>
          (await context.cookies()).find((cookie) => cookie.name === name)?.value;
        await context.route('**/api/**', async (route) => {
          const url = new URL(route.request().url());
          const access = await cookieValue('hs_access');
          const authorized = access !== undefined && model.validAccess.has(access);
          if (url.pathname === '/api/auth/me') {
            model.meCalls++;
            // The identity check first fails as expired (401); only the recovery probe that follows the
            // refresh conflict finds the identity service unavailable.
            if (model.meUnavailable && model.conflicts > 0)
              return json(route, { message: 'PRIVATE_BACKEND_DIAGNOSTIC' }, 503);
            return authorized
              ? json(route, { user: model.user, sessionId: model.sessionId })
              : json(route, { message: 'Unauthorized' }, 401);
          }
          if (url.pathname === '/api/auth/refresh' && route.request().method() === 'POST') {
            model.refreshCalls++;
            const refresh = await cookieValue('hs_refresh');
            if (refresh === model.currentRefresh) {
              const next = ++model.counter;
              model.used.add(model.currentRefresh);
              model.currentRefresh = `refresh-${next}`;
              model.validAccess.add(`access-${next}`);
              model.wins++;
              if (model.hold) await model.hold.promise;
              await context.addCookies([
                { name: 'hs_access', value: `access-${next}`, url: baseURL, httpOnly: true },
                { name: 'hs_refresh', value: `refresh-${next}`, url: baseURL, httpOnly: true },
              ]);
              return json(route, { user: model.user, sessionId: model.sessionId });
            }
            if (refresh !== undefined && model.used.has(refresh)) {
              model.conflicts++;
              return json(
                route,
                { code: 'AUTH_REFRESH_CONFLICT', message: 'Refresh token has already been used' },
                409,
              );
            }
            return json(route, { message: 'Unauthorized' }, 401);
          }
          if (url.pathname === '/api/notifications/read-all') {
            const expected = route.request().headers()['x-hiresense-expected-session'];
            model.readAllAttempts.push(expected ?? null);
            if (model.beforeWrite) {
              const change = model.beforeWrite;
              model.beforeWrite = null;
              change();
              return json(route, { message: 'Unauthorized' }, 401);
            }
            if (!authorized) return json(route, { message: 'Unauthorized' }, 401);
            if (expected !== undefined && expected !== model.sessionId)
              return json(
                route,
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'AUTH_SESSION_CHANGED',
                  message: 'The signed-in session changed. Reload and try again.',
                },
                409,
              );
            model.readAllOk++;
            return json(route, {});
          }
          if (url.pathname === '/api/notifications') {
            if (!authorized) return json(route, { message: 'Unauthorized' }, 401);
            return json(route, notificationsResponse([notification('Notif00000001')]));
          }
          return json(route, { message: 'Unconfigured isolated fixture endpoint' }, 404);
        });
      }

      async function seedCookies(context: BrowserContext, baseURL: string, refresh: string) {
        await context.addCookies([
          { name: 'hs_access', value: 'access-expired', url: baseURL, httpOnly: true },
          { name: 'hs_refresh', value: refresh, url: baseURL, httpOnly: true },
        ]);
      }

      const withoutWebLocks = () => {
        Object.defineProperty(Navigator.prototype, 'locks', {
          configurable: true,
          get() {
            return undefined;
          },
        });
      };

      test('without Web Locks a conflict never clears the winner and a later retry recovers', async ({
        context,
        baseURL,
      }, testInfo) => {
        await context.addInitScript(withoutWebLocks);
        const model = createAuthModel('refresh-1');
        model.hold = gate();
        await installAuthModel(context, baseURL!, model);
        await seedCookies(context, baseURL!, 'refresh-1');

        const pageA = await context.newPage();
        const pageB = await context.newPage();
        await Promise.all([
          pageA.goto('/candidate/notifications'),
          pageB.goto('/candidate/notifications'),
        ]);

        const changed = m('errors.sessionChangedRetry');
        await expect.poll(() => model.conflicts).toBe(1);
        // Exactly one refresh wins; the loser keeps its local auth and shows retryable feedback.
        const loserIsA = await pageA
          .getByText(changed, { exact: true })
          .isVisible()
          .catch(() => false);
        const loser = loserIsA ? pageA : pageB;
        const winner = loserIsA ? pageB : pageA;
        await expect(loser.getByText(changed, { exact: true })).toBeVisible();
        await expect(loser).not.toHaveURL(/\/login/);
        expect(model.wins).toBe(1);

        // The winner's Set-Cookie response only arrives now.
        model.hold.release();
        await expect(
          winner.getByText(m('notifications.events.APPLICATION_STAGE_CHANGED')).first(),
        ).toBeVisible();
        await loser.getByRole('button', { name: m('common.retry'), exact: true }).click();
        await expect(
          loser.getByText(m('notifications.events.APPLICATION_STAGE_CHANGED')).first(),
        ).toBeVisible();
        await expect(loser).not.toHaveURL(/\/login/);
        expect(model.wins).toBe(1);
        await loser.screenshot({
          path: testInfo.outputPath(`refresh-conflict-recovered-${locale}.png`),
          fullPage: true,
        });
      });

      test('with Web Locks the loser reuses the winner cookies without a second refresh', async ({
        context,
        baseURL,
      }) => {
        const model = createAuthModel('refresh-1');
        model.hold = gate();
        await installAuthModel(context, baseURL!, model);
        await seedCookies(context, baseURL!, 'refresh-1');

        const pageA = await context.newPage();
        const pageB = await context.newPage();
        await Promise.all([
          pageA.goto('/candidate/notifications'),
          pageB.goto('/candidate/notifications'),
        ]);
        await expect.poll(() => model.refreshCalls).toBe(1);
        // Both tabs have seen their expired identity check before the winner finishes.
        await expect.poll(() => model.meCalls).toBeGreaterThanOrEqual(2);
        model.hold.release();
        for (const page of [pageA, pageB]) {
          await expect(
            page.getByText(m('notifications.events.APPLICATION_STAGE_CHANGED')).first(),
          ).toBeVisible();
        }
        expect(model.refreshCalls).toBe(1);
        expect(model.conflicts).toBe(0);
      });

      test('a genuinely invalid refresh token signs the user out', async ({
        context,
        baseURL,
        page,
      }) => {
        const model = createAuthModel('refresh-1');
        await installAuthModel(context, baseURL!, model);
        await seedCookies(context, baseURL!, 'refresh-unknown');
        await page.goto('/candidate/notifications');
        await expect(page).toHaveURL(/\/login/);
        expect(model.wins).toBe(0);
      });

      test('an unavailable recovery probe keeps local auth and reports unavailable', async ({
        context,
        baseURL,
        page,
      }) => {
        await context.addInitScript(withoutWebLocks);
        const model = createAuthModel('refresh-1');
        model.used.add('refresh-stale');
        await installAuthModel(context, baseURL!, model);
        await seedCookies(context, baseURL!, 'refresh-stale');
        model.meUnavailable = true;
        await page.goto('/candidate/notifications');
        await expect(
          page.getByText(m('appShell.workspaceUnavailable'), { exact: true }),
        ).toBeVisible();
        await expect(page).not.toHaveURL(/\/login/);
        await expect(page.locator('body')).not.toContainText('PRIVATE_BACKEND_DIAGNOSTIC');
        expect(model.conflicts).toBe(1);
      });

      test('a write whose access token expired is replayed once after a same-session rotation and carries the expected session', async ({
        context,
        baseURL,
        page,
      }) => {
        const model = createAuthModel('refresh-1');
        await installAuthModel(context, baseURL!, model);
        await seedCookies(context, baseURL!, 'refresh-1');
        await page.goto('/candidate/notifications');
        const markAll = page
          .getByRole('button', { name: m('notifications.markAllRead'), exact: true })
          .first();
        await expect(markAll).toBeVisible();
        const refreshesBefore = model.refreshCalls;
        // The access cookie expires while this write is in flight.
        model.beforeWrite = () => model.validAccess.clear();
        await markAll.click();
        await expect.poll(() => model.readAllOk).toBe(1);
        expect(model.readAllAttempts).toEqual([candidateSessionId, candidateSessionId]);
        expect(model.refreshCalls).toBe(refreshesBefore + 1);
      });

      test('a write is never replayed under a different account after the refresh', async ({
        context,
        baseURL,
        page,
      }) => {
        const model = createAuthModel('refresh-1');
        await installAuthModel(context, baseURL!, model);
        await seedCookies(context, baseURL!, 'refresh-1');
        await page.goto('/candidate/notifications');
        const markAll = page
          .getByRole('button', { name: m('notifications.markAllRead'), exact: true })
          .first();
        await expect(markAll).toBeVisible();
        const refreshesBefore = model.refreshCalls;
        // Between the click and the server answer another tab signs in as someone else: the
        // cookies rotate to the other account, so this write sees an expired token.
        model.beforeWrite = () => {
          model.validAccess.clear();
          model.sessionId = 'Session00002';
          model.user = { ...candidateUser, id: 'Candidate002', email: 'other@stability.invalid' };
        };
        await markAll.click();
        await expect.poll(() => model.refreshCalls).toBe(refreshesBefore + 1);
        await page.waitForTimeout(500);
        expect(model.readAllAttempts).toEqual([candidateSessionId]);
        expect(model.readAllOk).toBe(0);
      });

      test('a session switched by another tab is rejected by the API check and the tab re-reads its identity', async ({
        context,
        baseURL,
        page,
      }) => {
        const model = createAuthModel('refresh-1');
        await installAuthModel(context, baseURL!, model);
        await seedCookies(context, baseURL!, 'refresh-1');
        await page.goto('/candidate/notifications');
        const markAll = page
          .getByRole('button', { name: m('notifications.markAllRead'), exact: true })
          .first();
        await expect(markAll).toBeVisible();
        const meBefore = model.meCalls;
        // The shared cookie already belongs to a different session than this tab last saw.
        model.sessionId = 'Session00002';
        await markAll.click();
        await expect(
          page.getByRole('alert').filter({ hasText: m('errors.authSessionChanged') }),
        ).toBeVisible();
        expect(model.readAllOk).toBe(0);
        await expect.poll(() => model.meCalls).toBeGreaterThan(meBefore);
      });
    });

    // ------------------------------------------------------------------ verify email and register
    test.describe('verify email', () => {
      const token = 'verification-token-value-long-enough-0123456789';

      test('the verify link never posts on load; the password form submits once and does not sign in', async ({
        page,
        context,
      }, testInfo) => {
        const posts: unknown[] = [];
        let meCalls = 0;
        await context.route('**/api/**', async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === '/api/auth/verify-email' && route.request().method() === 'POST') {
            posts.push(route.request().postDataJSON());
            return json(route, { verified: true });
          }
          if (url.pathname === '/api/auth/me') {
            meCalls++;
            return json(route, { message: 'Unauthorized' }, 401);
          }
          return json(route, { message: 'Unconfigured isolated fixture endpoint' }, 404);
        });
        await page.goto(`/verify-email?token=${token}`);
        await expect(
          page.getByRole('heading', { name: m('auth.verificationTitle') }),
        ).toBeVisible();
        await page.waitForLoadState('networkidle');
        expect(posts).toEqual([]);

        const password = page.getByLabel(m('auth.newPassword'), { exact: true });
        const confirm = page.getByLabel(m('auth.confirmPassword'), { exact: true });
        await expect(password).toHaveAttribute('autocomplete', 'new-password');
        await expect(confirm).toHaveAttribute('autocomplete', 'new-password');
        const submit = page.getByRole('button', {
          name: m('auth.verifyAndSetPassword'),
          exact: true,
        });

        await password.fill('correct horse battery');
        await confirm.fill('different horse battery');
        await submit.click();
        await expect(page.getByText(m('auth.passwordsDoNotMatch'), { exact: true })).toBeVisible();
        expect(posts).toEqual([]);

        await confirm.fill('correct horse battery');
        await submit.click();
        await expect(
          page.getByText(m('auth.emailVerified'), { exact: true }).first(),
        ).toBeVisible();
        expect(posts).toEqual([{ token, password: 'correct horse battery' }]);
        expect(meCalls).toBe(0);
        await expect(page.locator('a[href="/login"]')).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath(`verify-email-done-${locale}.png`),
          fullPage: true,
        });
      });

      test('register asks for the email only and offers resend for an already registered address', async ({
        page,
        context,
      }, testInfo) => {
        const email = 'new@stability.invalid';
        const registerBodies: unknown[] = [];
        const resendBodies: unknown[] = [];
        await context.route('**/api/**', async (route) => {
          const url = new URL(route.request().url());
          if (url.pathname === '/api/auth/register') {
            registerBodies.push(route.request().postDataJSON());
            return json(
              route,
              { statusCode: 409, error: 'Conflict', message: 'Email is already registered' },
              409,
            );
          }
          if (url.pathname === '/api/auth/resend-verification') {
            resendBodies.push(route.request().postDataJSON());
            return json(route, { sent: true });
          }
          return json(route, { message: 'Unconfigured isolated fixture endpoint' }, 404);
        });
        await page.goto('/login?mode=register');
        await expect(page.getByLabel(m('auth.email'), { exact: true })).toBeVisible();
        await expect(page.getByLabel(m('auth.password'))).toHaveCount(0);
        await expect(page.getByLabel(m('auth.confirmPassword'))).toHaveCount(0);
        await page.getByLabel(m('auth.email'), { exact: true }).fill(email);
        await page.getByRole('button', { name: m('auth.createAccount'), exact: true }).click();
        await expect(
          page.getByRole('alert').filter({ hasText: m('errors.emailRegistered') }),
        ).toBeVisible();
        expect(registerBodies).toEqual([{ email }]);
        await page.screenshot({
          path: testInfo.outputPath(`register-conflict-${locale}.png`),
          fullPage: true,
        });
        await page.getByRole('button', { name: m('auth.resendForExisting'), exact: true }).click();
        await expect(page.getByRole('heading', { name: m('auth.checkEmail') })).toBeVisible();
        expect(resendBodies).toEqual([{ email }]);
      });
    });

    // ------------------------------------------------------------------ recruiter request revision
    test.describe('recruiter requests', () => {
      test('audit: recruiter request revision binds the decision to the reviewed content', async ({
        page,
        context,
      }, testInfo) => {
        const adminUser = {
          id: 'Admin0000001',
          email: 'admin@stability.invalid',
          avatarUrl: null,
          roles: ['ADMIN', 'CANDIDATE'],
          workspaces: ['candidate', 'recruiter', 'admin'],
        };
        const state = { revision: 1, name: 'Acme Hiring', approved: false };
        const patches: Array<Record<string, unknown>> = [];
        const item = () => ({
          id: 'Request00001',
          status: 'PENDING',
          revision: state.revision,
          company: {
            name: state.name,
            description: 'Verified company profile.',
            websiteUrl: 'https://example.com',
            headquartersAddress: 'Hanoi',
            companySizeMin: 10,
            companySizeMax: 50,
            industries: ['Software'],
          },
          requester: {
            id: candidateUser.id,
            email: candidateUser.email,
            status: 'ACTIVE',
            emailVerifiedAt: timestamp,
          },
          approvedCompany: null,
          reviewedBy: null,
          reviewedAt: null,
          decisionReason: null,
          createdAt: timestamp,
          updatedAt: timestamp,
        });
        await context.route('**/api/**', async (route) => {
          const url = new URL(route.request().url());
          const method = route.request().method();
          if (url.pathname === '/api/auth/me')
            return json(route, { user: adminUser, sessionId: candidateSessionId });
          if (url.pathname === '/api/admin/recruiter-requests' && method === 'GET') {
            const items = state.approved ? [] : [item()];
            return json(route, {
              items,
              pagination: { page: 1, limit: 25, total: items.length, totalPages: items.length },
            });
          }
          if (url.pathname === '/api/admin/recruiter-requests/Request00001' && method === 'PATCH') {
            const body = route.request().postDataJSON() as Record<string, unknown>;
            patches.push(body);
            if (body.expectedRevision !== state.revision)
              return json(
                route,
                {
                  statusCode: 409,
                  error: 'Conflict',
                  code: 'RECRUITER_REQUEST_CHANGED',
                  message:
                    'Recruiter request changed since it was opened. Reload and review it again.',
                },
                409,
              );
            state.approved = true;
            return json(route, {
              id: 'Request00001',
              status: 'APPROVED',
              reviewedAt: timestamp,
              reason: body.reason,
              company: { id: 'Company00001', name: state.name, slug: 'acme-hiring' },
            });
          }
          return json(route, { message: 'Unconfigured isolated fixture endpoint' }, 404);
        });

        const approve = m('admin.approve');
        const openApprove = async () => {
          await page.getByRole('button', { name: m('admin.rowActions'), exact: true }).click();
          await page.getByRole('menuitem', { name: approve, exact: true }).click();
          await page
            .getByLabel(m('admin.requestDecisionReasonLabel', { label: approve }))
            .fill('Company details verified');
        };

        await page.goto('/admin/recruiter-requests');
        await expect(page.getByText('Acme Hiring', { exact: true })).toBeVisible();
        await openApprove();
        // The requester edits the pending request while the dialog is open.
        state.revision = 2;
        state.name = 'Acme Hiring Renamed';
        await page.getByRole('button', { name: m('admin.confirmApprove') }).click();

        await expect(
          page.getByRole('alert').filter({ hasText: m('errors.recruiterRequestChanged') }),
        ).toBeVisible();
        expect(patches).toHaveLength(1);
        expect(patches[0]?.expectedRevision).toBe(1);
        await expect(page.getByRole('alertdialog')).toHaveCount(0);
        // The list reloads with the new content; nothing is retried automatically.
        await expect(page.getByText('Acme Hiring Renamed', { exact: true })).toBeVisible();
        expect(patches).toHaveLength(1);
        await page.screenshot({
          path: testInfo.outputPath(`recruiter-request-changed-${locale}.png`),
          fullPage: true,
        });

        await openApprove();
        await page.getByRole('button', { name: m('admin.confirmApprove') }).click();
        await expect(page.getByText(m('admin.noRequestsFound'), { exact: true })).toBeVisible();
        expect(patches).toHaveLength(2);
        expect(patches[1]?.expectedRevision).toBe(2);
      });
    });

    // ------------------------------------------------------------------ application result view
    test('withdraw and load failures keep the application visible and clear on success', async ({
      page,
      context,
    }, testInfo) => {
      const stage = {
        id: 'Stage0000001',
        code: 'APPLIED',
        name: 'Applied',
        ordinal: 1,
        isTerminal: false,
        terminalOutcome: null,
      };
      const application = {
        id: applicationId,
        jobId: 'Job000000001',
        jobVersionId: 'Version00001',
        resumeVersionId: 'ResumeVer001',
        coverLetter: null,
        appliedAt: timestamp,
        withdrawnAt: null,
        currentStage: stage,
        job: {
          id: 'Job000000001',
          slug: 'backend',
          status: 'PUBLISHED',
          company: {
            id: 'Company00001',
            name: 'Stability Company',
            slug: 'stability',
            description: null,
            websiteUrl: null,
          },
        },
        jobVersion: {
          id: 'Version00001',
          versionNo: 1,
          title: 'Backend Developer',
          summary: null,
          employmentType: 'FULL_TIME',
          workplaceType: 'REMOTE',
        },
        resumeVersion: {
          id: 'ResumeVer001',
          versionNo: 1,
          resume: { id: resumeId, name: 'Stability CV' },
        },
      };
      const base = `/api/candidates/me/applications/${applicationId}`;
      let withdraws = 0;
      await installCandidateApi(context, async (route, url) => {
        if (url.pathname === base) return (await json(route, application), true);
        if (url.pathname === `${base}/matching/current`)
          return (await json(route, { message: 'none' }, 404), true);
        if (url.pathname === `${base}/interviews`) return (await json(route, []), true);
        if (url.pathname === `${base}/activity`) {
          return (
            withdraws < 2
              ? await json(route, { message: 'PRIVATE_BACKEND_DIAGNOSTIC' }, 503)
              : await json(route, []),
            true
          );
        }
        if (url.pathname === `${base}/withdraw` && route.request().method() === 'POST') {
          withdraws++;
          return (
            withdraws === 1
              ? await json(route, { message: 'Application can no longer be withdrawn' }, 409)
              : await json(route, {}),
            true
          );
        }
        if (url.pathname === '/api/notifications')
          return (await json(route, notificationsResponse([])), true);
        return false;
      });

      await page.goto(`/candidate/applications/${applicationId}`);
      await expect(page.getByRole('heading', { name: 'Backend Developer' })).toBeVisible();
      // Timeline load failed: inline safe banner, application still visible.
      const unavailable = m('errors.serviceUnavailable');
      await expect(page.getByRole('alert').filter({ hasText: unavailable })).toBeVisible();
      await expect(page.locator('body')).not.toContainText('PRIVATE_BACKEND_DIAGNOSTIC');

      const withdraw = async () => {
        await page.getByRole('button', { name: m('matching.withdraw'), exact: true }).click();
        await page
          .getByRole('button', { name: m('matching.withdrawApplication'), exact: true })
          .click();
      };
      await withdraw();
      const conflict = page.getByRole('alert').filter({ hasText: m('errors.withdrawUnavailable') });
      await expect(conflict).toBeVisible();
      await expect(page.getByRole('heading', { name: 'Backend Developer' })).toBeVisible();
      await page.screenshot({
        path: testInfo.outputPath(`withdraw-conflict-${locale}.png`),
        fullPage: true,
      });

      await withdraw();
      await expect(conflict).toHaveCount(0);
      // The reload after a successful withdraw loaded the timeline: the stale banner is gone.
      await expect(page.getByRole('alert').filter({ hasText: unavailable })).toHaveCount(0);
      await expect(page.getByRole('heading', { name: 'Backend Developer' })).toBeVisible();
    });

    // ------------------------------------------------------------------ resumes
    test.describe('resumes', () => {
      const resume = {
        id: resumeId,
        name: 'Stability CV',
        isDefault: true,
        currentVersionId: versionId,
        currentVersion: {
          id: versionId,
          versionNo: 1,
          createdAt: timestamp,
          file: { originalFilename: 'cv.pdf', sizeBytes: '2048' },
        },
        createdAt: timestamp,
        updatedAt: timestamp,
      };
      const run = (status: string, warnings: string[] = []) => ({
        id: 'Run000000001',
        status,
        detectedLanguage: 'en',
        errorCode: null,
        errorMessage: null,
        pipeline: { code: 'resume-parser-v2.1', semanticVersion: '2.1.0' },
        result:
          status === 'SUCCEEDED'
            ? {
                intelligence: {
                  sections: [],
                  experiences: [],
                  educations: [],
                  experienceSummary: { summedMonths: 0, uniqueMonths: 0 },
                  warnings,
                },
              }
            : null,
      });

      test('manager dialog shows safe localized errors, never backend diagnostics', async ({
        page,
        context,
      }, testInfo) => {
        await installCandidateApi(context, async (route, url) => {
          if (url.pathname === '/api/candidates/me') return (await json(route, {}), true);
          if (url.pathname === '/api/resumes') return (await json(route, [resume]), true);
          if (url.pathname === `/api/resumes/${resumeId}/versions/${versionId}/parse-runs/latest`)
            return (await json(route, run('SUCCEEDED')), true);
          if (url.pathname === `/api/resumes/${resumeId}`)
            return (
              await json(
                route,
                { message: 'PRIVATE_BACKEND_DIAGNOSTIC', stack: 'Error: at secret.ts:1' },
                500,
              ),
              true
            );
          if (url.pathname === '/api/notifications')
            return (await json(route, notificationsResponse([])), true);
          return false;
        });
        await page.goto('/candidate/resumes');
        await page
          .getByRole('button', { name: m('candidate.managerManageButton'), exact: true })
          .click();
        const alert = page.getByRole('alert').filter({ hasText: m('errors.serviceUnavailable') });
        await expect(alert).toBeVisible();
        await expect(page.locator('body')).not.toContainText('PRIVATE_BACKEND_DIAGNOSTIC');
        await page.screenshot({
          path: testInfo.outputPath(`resume-dialog-error-${locale}.png`),
          fullPage: true,
        });
      });

      test('fallback refresh keeps one request in flight, shows allowlisted notices and a filtered-empty state', async ({
        page,
        context,
      }, testInfo) => {
        let latestCalls = 0;
        let inFlight = 0;
        let maxInFlight = 0;
        const second = gate();
        await installCandidateApi(context, async (route, url) => {
          if (url.pathname === '/api/candidates/me') return (await json(route, {}), true);
          if (url.pathname === '/api/resumes') return (await json(route, [resume]), true);
          if (url.pathname === `/api/resumes/${resumeId}/versions/${versionId}/parse-runs/latest`) {
            latestCalls++;
            inFlight++;
            maxInFlight = Math.max(maxInFlight, inFlight);
            if (latestCalls === 2) await second.promise;
            inFlight--;
            await json(
              route,
              latestCalls < 2
                ? run('PENDING')
                : run('SUCCEEDED', [
                    'LLM_OUTPUT_UNGROUNDED_DROPPED',
                    'LLM_EXTRACTION_FAILED_FALLBACK_RULE_BASED',
                    'INTERNAL_PIPELINE_WARNING',
                  ]),
            );
            return true;
          }
          if (url.pathname === '/api/notifications')
            return (await json(route, notificationsResponse([])), true);
          return false;
        });
        await page.clock.install();
        await page.goto('/candidate/resumes');
        await expect.poll(() => latestCalls).toBe(1);
        // Realtime is not configured here, so the active-run REST fallback (15s) drives the refresh.
        await page.clock.fastForward(15_000);
        await expect.poll(() => latestCalls).toBe(2);
        // The second poll is still in flight: no overlapping poll is started however long it takes.
        await page.clock.fastForward(20_000);
        expect(latestCalls).toBe(2);
        expect(maxInFlight).toBe(1);
        second.release();
        await expect(
          page.getByText(m('candidate.resumesSimplifiedExtractionNotice'), { exact: true }),
        ).toBeVisible();
        await expect(
          page.getByText(m('candidate.resumesUnverifiedEvidenceNotice'), { exact: true }),
        ).toBeVisible();
        await expect(page.locator('body')).not.toContainText('LLM_');
        await expect(page.locator('body')).not.toContainText('INTERNAL_PIPELINE_WARNING');
        // Terminal run: polling stops.
        await page.clock.fastForward(10_000);
        expect(latestCalls).toBe(2);

        await page.getByText(m('domain.processingStatus.FAILED'), { exact: true }).first().click();
        await expect(
          page.getByText(m('candidate.resumesFilteredEmptyTitle'), { exact: true }),
        ).toBeVisible();
        await page.screenshot({
          path: testInfo.outputPath(`resumes-filtered-empty-${locale}.png`),
          fullPage: true,
        });
      });
    });

    // ------------------------------------------------------------------ notifications
    test.describe('notifications', () => {
      test('re-reading a row does not drift the badge; failures give feedback; other tabs converge through visibility and the collection fallback', async ({
        context,
      }, testInfo) => {
        const items = [notification('Notif00000001'), notification('Notif00000002')];
        let readAllFailures = 1;
        await installCandidateApi(context, async (route, url) => {
          if (url.pathname === '/api/notifications' && route.request().method() === 'GET')
            return (await json(route, notificationsResponse(items)), true);
          const read = url.pathname.match(/^\/api\/notifications\/([^/]+)\/read$/);
          if (read) {
            const item = items.find((entry) => entry.id === read[1]);
            if (item) item.readAt = item.readAt ?? timestamp;
            return (
              await json(route, {
                readAt: item?.readAt ?? timestamp,
                targetPath: '/candidate/notifications',
              }),
              true
            );
          }
          if (url.pathname === '/api/notifications/read-all') {
            if (readAllFailures-- > 0)
              return (await json(route, { message: 'PRIVATE_BACKEND_DIAGNOSTIC' }, 500), true);
            for (const item of items) item.readAt = item.readAt ?? timestamp;
            return (await json(route, {}), true);
          }
          return false;
        });
        const pageA = await context.newPage();
        const pageB = await context.newPage();
        await pageB.clock.install();
        await Promise.all([
          pageA.goto('/candidate/notifications'),
          pageB.goto('/candidate/notifications'),
        ]);
        const badge = (page: Page) =>
          page
            .getByRole('button', { name: m('notifications.title'), exact: true })
            .getByText(/^\d$/);
        await expect(badge(pageA)).toHaveText('2');

        const row = pageA.getByText(m('notifications.events.APPLICATION_STAGE_CHANGED')).first();
        await row.click();
        await row.click();
        // Authoritative count: one of two rows is read, however many times it was clicked.
        await expect(badge(pageA)).toHaveText('1');

        await pageA
          .getByRole('button', { name: m('notifications.markAllRead'), exact: true })
          .first()
          .click();
        await expect(
          pageA.getByRole('alert').filter({ hasText: m('errors.serviceUnavailable') }),
        ).toBeVisible();
        await expect(badge(pageA)).toHaveText('1');
        await pageA.screenshot({
          path: testInfo.outputPath(`notifications-failure-${locale}.png`),
          fullPage: true,
        });

        await pageA
          .getByRole('button', { name: m('notifications.markAllRead'), exact: true })
          .first()
          .click();
        await expect(badge(pageA)).toHaveCount(0);
        await expect(
          pageA.getByRole('alert').filter({ hasText: m('errors.serviceUnavailable') }),
        ).toHaveCount(0);
        // Without a realtime channel the second tab converges when it is visible again or on the 30s collection fallback; the
        // cross-tab push path is covered by realtime-e2e.
        await pageB.bringToFront();
        await pageB.clock.fastForward(31_000);
        await expect(badge(pageB)).toHaveCount(0);
      });

      test('settings are localized, toggles expose state and a failed registration removes only the new subscription', async ({
        page,
        context,
      }, testInfo) => {
        await page.addInitScript(() => {
          const state = { unsubscribed: [] as string[], subscribes: 0 };
          Reflect.set(window, '__push', state);
          let current: { id: string } | null = null;
          const makeSubscription = (id: string) => ({
            id,
            endpoint: `https://push.invalid/${id}`,
            expirationTime: null,
            getKey: () => new Uint8Array([1, 2, 3]).buffer,
            unsubscribe: async () => {
              state.unsubscribed.push(id);
              return true;
            },
          });
          const registration = {
            active: { postMessage: () => undefined },
            pushManager: {
              getSubscription: async () => current,
              subscribe: async () => {
                state.subscribes++;
                const created = makeSubscription(`new-${state.subscribes}`);
                current = created;
                return created;
              },
            },
          };
          Object.defineProperty(navigator, 'serviceWorker', {
            configurable: true,
            value: {
              getRegistration: async () => registration,
              register: async () => registration,
              ready: Promise.resolve(registration),
            },
          });
          if (!('PushManager' in window))
            Reflect.set(window, 'PushManager', function PushManager() {});
          Object.defineProperty(window, 'Notification', {
            configurable: true,
            value: Object.assign(function Notification() {}, {
              permission: 'default',
              requestPermission: async () => 'granted',
            }),
          });
        });
        await installCandidateApi(context, async (route, url) => {
          if (url.pathname === '/api/account/me')
            return (
              await json(route, {
                id: candidateUser.id,
                email: candidateUser.email,
                emailVerified: true,
                roles: ['CANDIDATE'],
                workspaces: ['candidate'],
                recruiterRequest: null,
              }),
              true
            );
          if (url.pathname === '/api/notifications/preferences')
            return (
              await json(route, {
                locale: 'vi',
                globals: {
                  candidate: { pushEnabled: true, emailEnabled: true, operationsEnabled: false },
                },
                overrides: [],
                channels: {
                  push: { enabled: true, reason: null },
                  email: { enabled: true, reason: null },
                },
              }),
              true
            );
          if (url.pathname === '/api/notifications/push-config')
            return (await json(route, { enabled: true, publicKey: 'AQIDBA' }), true);
          if (
            url.pathname === '/api/notifications/push-subscriptions' &&
            route.request().method() === 'POST'
          )
            return (await json(route, { message: 'PRIVATE_BACKEND_DIAGNOSTIC' }, 500), true);
          if (url.pathname === '/api/notifications')
            return (await json(route, notificationsResponse([])), true);
          return false;
        });
        await page.goto('/candidate/settings?section=notifications');
        await expect(page.getByText(m('notifications.pushTitle'), { exact: true })).toBeVisible();
        await expect(
          page.getByText(m('notifications.pushDescription'), { exact: true }),
        ).toBeVisible();
        const emailToggle = page.getByRole('button', {
          name: m('notifications.emailToggleLabel', { workspace: m('appShell.candidate') }),
          exact: true,
        });
        await expect(emailToggle).toHaveAttribute('aria-pressed', 'true');
        await expect(emailToggle).toHaveText(m('notifications.toggleOn'));

        const pushToggle = page.getByRole('button', {
          name: m('notifications.enablePush'),
          exact: true,
        });
        await expect(pushToggle).toHaveAttribute('aria-pressed', 'false');
        await pushToggle.click();
        await expect(page.getByText(m('errors.serviceUnavailable')).first()).toBeVisible();
        await expect(page.locator('body')).not.toContainText('PRIVATE_BACKEND_DIAGNOSTIC');
        const pushState: { unsubscribed: string[]; subscribes: number } = await page.evaluate(() =>
          Reflect.get(window, '__push'),
        );
        expect(pushState.subscribes).toBe(1);
        expect(pushState.unsubscribed).toEqual(['new-1']);
        await expect(pushToggle).toHaveAttribute('aria-pressed', 'false');
        await page.screenshot({
          path: testInfo.outputPath(`notification-settings-${locale}.png`),
          fullPage: true,
        });
      });

      test('a failed push status check keeps preferences visible; email follows capability and push preference is per workspace', async ({
        page,
        context,
      }, testInfo) => {
        await page.addInitScript(() => {
          Reflect.set(window, '__pushFail', true);
          const registration = {
            active: { postMessage: () => undefined },
            pushManager: {
              getSubscription: async () => {
                if (Reflect.get(window, '__pushFail')) throw new Error('PRIVATE_PUSH_DIAGNOSTIC');
                return null;
              },
            },
          };
          Object.defineProperty(navigator, 'serviceWorker', {
            configurable: true,
            value: {
              getRegistration: async () => registration,
              register: async () => registration,
              ready: Promise.resolve(registration),
            },
          });
          if (!('PushManager' in window))
            Reflect.set(window, 'PushManager', function PushManager() {});
          Object.defineProperty(window, 'Notification', {
            configurable: true,
            value: Object.assign(function Notification() {}, {
              permission: 'default',
              requestPermission: async () => 'granted',
            }),
          });
        });
        const preferenceBodies: unknown[] = [];
        const prefs = (pushEnabled: boolean) => ({
          locale: 'vi',
          globals: {
            candidate: { pushEnabled, emailEnabled: true, operationsEnabled: false },
          },
          overrides: [],
          channels: {
            push: { enabled: true, reason: null },
            email: { enabled: false, reason: 'EMAIL_NOT_CONFIGURED' },
          },
        });
        await installCandidateApi(context, async (route, url) => {
          if (url.pathname === '/api/account/me')
            return (
              await json(route, {
                id: candidateUser.id,
                email: candidateUser.email,
                emailVerified: true,
                roles: ['CANDIDATE'],
                workspaces: ['candidate'],
                recruiterRequest: null,
              }),
              true
            );
          if (url.pathname === '/api/notifications/preferences') {
            if (route.request().method() === 'PUT') {
              const body = route.request().postDataJSON();
              preferenceBodies.push(body);
              return (await json(route, prefs(body.pushEnabled)), true);
            }
            return (await json(route, prefs(true)), true);
          }
          if (url.pathname === '/api/notifications')
            return (await json(route, notificationsResponse([])), true);
          return false;
        });
        await page.goto('/candidate/settings?section=notifications');
        await expect(page.getByText(m('notifications.pushStatusCheckFailed'))).toBeVisible();
        await expect(page.locator('body')).not.toContainText('PRIVATE_PUSH_DIAGNOSTIC');
        const emailToggle = page.getByRole('button', {
          name: m('notifications.emailToggleLabel', { workspace: m('appShell.candidate') }),
          exact: true,
        });
        await expect(emailToggle).toBeVisible();
        await expect(emailToggle).toBeDisabled();
        await expect(emailToggle).toHaveAttribute('aria-pressed', 'false');
        await expect(page.getByText(m('notifications.emailUnavailable'))).toBeVisible();

        await page.evaluate(() => Reflect.set(window, '__pushFail', false));
        await page.getByRole('button', { name: m('notifications.retryPushStatus') }).click();
        await expect(page.getByText(m('notifications.pushStatusCheckFailed'))).toHaveCount(0);
        await expect(
          page.getByRole('button', { name: m('notifications.enablePush'), exact: true }),
        ).toBeVisible();

        const pushPreference = page.getByRole('button', {
          name: m('notifications.pushPreferenceLabel', { workspace: m('appShell.candidate') }),
          exact: true,
        });
        await expect(pushPreference).toHaveAttribute('aria-pressed', 'true');
        await pushPreference.click();
        await expect(pushPreference).toHaveAttribute('aria-pressed', 'false');
        expect(preferenceBodies).toEqual([{ workspace: 'candidate', pushEnabled: false }]);
        await page.screenshot({
          path: testInfo.outputPath(`notification-settings-capability-${locale}.png`),
          fullPage: true,
        });
      });
    });

    // ------------------------------------------------------------------ public shell sign-out
    test('failed server logout shows the revocation warning', async ({ page, context }) => {
      let logoutCalls = 0;
      await installCandidateApi(context, async (route, url) => {
        if (url.pathname === '/api/auth/logout' && route.request().method() === 'POST') {
          logoutCalls++;
          return (await json(route, { message: 'PRIVATE_BACKEND_DIAGNOSTIC' }, 500), true);
        }
        if (url.pathname === '/api/notifications')
          return (await json(route, notificationsResponse([])), true);
        return false;
      });
      await page.goto('/jobs');
      if (variant.width >= 768) {
        await page
          .getByRole('button', { name: m('public.shell.openAccountMenu'), exact: true })
          .click();
        await page.getByRole('menuitem', { name: m('public.shell.signOut'), exact: true }).click();
      } else {
        await page
          .getByRole('button', { name: m('public.shell.openNavigation'), exact: true })
          .click();
        await page.getByRole('button', { name: m('public.shell.signOut'), exact: true }).click();
      }
      await expect(
        page.getByText(m('appShell.sessionRevokeFailed'), { exact: true }),
      ).toBeVisible();
      expect(logoutCalls).toBe(1);
      await expect(page.locator('body')).not.toContainText('PRIVATE_BACKEND_DIAGNOSTIC');
    });

    test('audit: metrics path is not forwarded by the web origin', async ({ request }) => {
      const response = await request.get('/api/metrics', { maxRedirects: 0 });
      expect(response.status()).toBe(404);
      expect(await response.text()).not.toContain('# HELP');
    });
  });
}
