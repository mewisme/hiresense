import { Camoufox } from 'camoufox-js';
import type { Browser, BrowserContext } from 'playwright-core';

import { log } from '../log.js';
import { PATHS } from '../paths.js';

export interface BrowserOptions {
  headed?: boolean;
  storageStatePath?: string | null;
}

/**
 * Launch Camoufox (anti-detect Firefox) for market crawl.
 * @see https://camoufox.com/
 */
export async function launchBrowser(opts: BrowserOptions = {}): Promise<{
  browser: Browser;
  context: BrowserContext;
}> {
  log('info', 'launching Camoufox…');
  const browser = (await Camoufox({
    headless: !opts.headed,
    os: 'windows',
    locale: 'vi-VN',
    humanize: true,
  })) as Browser;

  let context: BrowserContext;
  if (opts.storageStatePath) {
    context = await browser.newContext({
      storageState: opts.storageStatePath,
    });
  } else if (browser.contexts().length > 0) {
    context = browser.contexts()[0]!;
  } else {
    context = await browser.newContext();
  }

  return { browser, context };
}

export async function delay(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function saveStorageState(context: BrowserContext): Promise<void> {
  await context.storageState({ path: PATHS.authState });
}
