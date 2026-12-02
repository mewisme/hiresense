import fs from 'node:fs';

import type { BrowserContext, Locator, Page } from 'playwright-core';

import { log } from '../log.js';
import { PATHS, redactSecrets } from '../paths.js';
import { delay, saveStorageState } from './browser.js';
import { getSelectors, resolveCredentialsPath, type SiteConfig } from './site-config.js';
import { CrawlFailure } from './failure.js';
import type { FailureCode } from './schema.js';

export { CrawlFailure };

export type AuthMode = 'off' | 'auto' | 'required';

export interface Credentials {
  email: string;
  password: string;
}

export function loadCredentials(config: SiteConfig): Credentials | null {
  const filePath = resolveCredentialsPath(config);
  if (!filePath || !fs.existsSync(filePath)) return null;
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as Record<string, unknown>;
  const email = typeof raw.email === 'string' ? raw.email : null;
  const password = typeof raw.password === 'string' ? raw.password : null;
  if (!email || !password) return null;
  return { email, password };
}

/** Full-page Cloudflare interstitial / Turnstile challenge UI only. */
const CF_INTERSTITIAL_SELECTORS = [
  '#challenge-form',
  '#challenge-stage',
  '#cf-challenge-running',
  '.cf-challenge-running',
  'div#cf-wrapper',
  'iframe[src*="challenges.cloudflare.com"]',
].join(', ');

async function isMeaningfullyVisible(locator: Locator): Promise<boolean> {
  const el = locator.first();
  if (!(await el.count().catch(() => 0))) return false;
  if (!(await el.isVisible().catch(() => false))) return false;
  const box = await el.boundingBox().catch(() => null);
  // Ignore 0×0 / tiny tracking widgets and off-screen nodes.
  return !!box && box.width >= 40 && box.height >= 40;
}

/**
 * True only when a real Cloudflare challenge screen is showing —
 * not when CF scripts/tokens exist in a normal page.
 */
export async function isCloudflareChallenge(page: Page): Promise<boolean> {
  const title = ((await page.title().catch(() => '')) ?? '').trim().toLowerCase();
  if (
    title === 'just a moment...' ||
    title === 'just a moment' ||
    title.startsWith('just a moment') ||
    title.includes('attention required') ||
    title === 'verify you are human'
  ) {
    // Confirm the interstitial UI is actually up (title alone can lag after pass).
    if (await isMeaningfullyVisible(page.locator(CF_INTERSTITIAL_SELECTORS))) {
      return true;
    }
    // Some CF builds only set the title + short body copy.
    const h1 = (
      (await page
        .locator('h1')
        .first()
        .textContent()
        .catch(() => '')) ?? ''
    )
      .trim()
      .toLowerCase();
    if (
      h1.includes('just a moment') ||
      h1.includes('verify you are human') ||
      h1.includes('attention required')
    ) {
      return true;
    }
  }

  if (await isMeaningfullyVisible(page.locator(CF_INTERSTITIAL_SELECTORS))) {
    return true;
  }

  // Visible Turnstile widget that covers a real checkbox area (not invisible siteverify).
  if (
    await isMeaningfullyVisible(
      page.locator(
        '.cf-turnstile[data-size="normal"], .cf-turnstile iframe, iframe[src*="turnstile"]',
      ),
    )
  ) {
    return true;
  }

  return false;
}

/** Visible bot-challenge UI (CF interstitial or configured captcha overlays). */
export async function isVisibleBotChallenge(page: Page, config: SiteConfig): Promise<boolean> {
  if (await isCloudflareChallenge(page)) return true;

  const sel = getSelectors(config);
  for (const hint of [sel.captcha, sel.challenge]) {
    if (!hint?.trim()) continue;
    // Skip broad class*=recaptcha style noise from defaults when only hidden iframes exist.
    if (await isMeaningfullyVisible(page.locator(hint))) return true;
  }
  return false;
}

export async function detectChallenge(page: Page, config: SiteConfig): Promise<FailureCode | null> {
  if (await isVisibleBotChallenge(page, config)) return 'AUTH_CHALLENGE';

  const sel = getSelectors(config);
  if (await isMeaningfullyVisible(page.locator(sel.accessDenied))) {
    return 'ACCESS_DENIED';
  }

  // Rate-limit / deny: only check short visible headings, not full HTML/scripts.
  const visibleText = (
    (await page
      .locator('h1, h2, [role="alert"], .error, .alert')
      .allTextContents()
      .catch(() => [])) ?? []
  )
    .join(' ')
    .toLowerCase();

  if (
    visibleText.includes('too many requests') ||
    /\brate[\s_-]?limit(?:ed|ing)?\b/.test(visibleText)
  ) {
    return 'RATE_LIMITED';
  }
  if (
    /\baccess denied\b/.test(visibleText) ||
    visibleText.includes('bạn đã bị chặn') ||
    visibleText.includes('truy cập bị từ chối')
  ) {
    return 'ACCESS_DENIED';
  }
  return null;
}

export interface WaitChallengeOptions {
  pollMs?: number;
  /** 0 = wait until Ctrl+C (default). */
  timeoutMs?: number;
  aborted?: () => boolean;
}

/**
 * Poll until a *visible* Cloudflare/captcha screen is gone.
 */
export async function waitForHumanChallengeClear(
  page: Page,
  config: SiteConfig,
  opts: WaitChallengeOptions = {},
): Promise<boolean> {
  const pollMs = opts.pollMs ?? 2_000;
  const timeoutMs = opts.timeoutMs ?? 0;
  const started = Date.now();
  let announced = false;
  let lastTick = 0;

  // If nothing visible right now, do not wait.
  if (!(await isVisibleBotChallenge(page, config))) {
    return true;
  }

  while (true) {
    if (opts.aborted?.()) return false;

    const still = await isVisibleBotChallenge(page, config);
    if (!still) {
      if (announced) log('ok', 'captcha cleared — continuing');
      return true;
    }

    if (!announced) {
      announced = true;
      log(
        'warn',
        'Cloudflare/captcha screen visible — solve it in the browser; polling until clear (Ctrl+C aborts)',
      );
    }

    const elapsed = Date.now() - started;
    if (timeoutMs > 0 && elapsed >= timeoutMs) {
      log('fail', `captcha still visible after ${Math.round(timeoutMs / 1000)}s`);
      return false;
    }

    if (elapsed - lastTick >= 15_000) {
      lastTick = elapsed;
      log('wait', `still waiting for captcha… ${Math.round(elapsed / 1000)}s`);
    }

    await delay(pollMs);
  }
}

export async function ensureAuth(
  context: BrowserContext,
  config: SiteConfig,
  mode: AuthMode,
  page?: Page,
  abort?: () => boolean,
): Promise<Credentials | null> {
  if (mode === 'off') return null;

  if (fs.existsSync(PATHS.authState) && mode === 'auto') {
    return loadCredentials(config);
  }

  const creds = loadCredentials(config);
  if (!creds) {
    if (mode === 'required') {
      throw new CrawlFailure('AUTH_REQUIRED', 'Credentials file missing or incomplete');
    }
    return null;
  }

  const ownsPage = !page;
  const loginPage = page ?? (await context.newPage());
  try {
    const loginUrl = new URL(config.loginPath ?? '/login', config.baseUrl).toString();
    await loginPage.goto(loginUrl, { waitUntil: 'domcontentloaded' });
    let challenge = await detectChallenge(loginPage, config);
    if (challenge === 'AUTH_CHALLENGE') {
      const ok = await waitForHumanChallengeClear(loginPage, config, {
        aborted: abort,
      });
      if (!ok) throw new CrawlFailure('AUTH_CHALLENGE', 'Login captcha not cleared');
      challenge = await detectChallenge(loginPage, config);
    }
    if (challenge) {
      throw new CrawlFailure(
        challenge,
        redactSecrets('Login page blocked', [creds.email, creds.password]),
      );
    }
    const sel = getSelectors(config);
    await loginPage.locator(sel.loginEmail).first().fill(creds.email);
    await loginPage.locator(sel.loginPassword).first().fill(creds.password);
    await loginPage.locator(sel.loginSubmit).first().click();
    await delay(1000);
    let after = await detectChallenge(loginPage, config);
    if (after === 'AUTH_CHALLENGE') {
      const ok = await waitForHumanChallengeClear(loginPage, config, {
        aborted: abort,
      });
      if (!ok) throw new CrawlFailure('AUTH_CHALLENGE', 'Login requires manual verification');
      after = await detectChallenge(loginPage, config);
    }
    if (after) {
      throw new CrawlFailure(after, 'Login requires manual verification');
    }
    const stillLogin = loginPage.url().toLowerCase().includes('login');
    if (stillLogin) {
      throw new CrawlFailure('AUTH_FAILED', 'Login did not succeed');
    }
    await saveStorageState(context);
    return creds;
  } finally {
    if (ownsPage) await loginPage.close();
  }
}
