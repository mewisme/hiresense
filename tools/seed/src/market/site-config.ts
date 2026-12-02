import fs from 'node:fs';
import path from 'node:path';

import { PATHS, REPO_ROOT } from '../paths.js';

export interface SiteSelectors {
  loginEmail?: string;
  loginPassword?: string;
  loginSubmit?: string;
  challenge?: string;
  accessDenied?: string;
  captcha?: string;
}

export interface SiteConfig {
  baseUrl: string;
  loginPath?: string;
  credentialsPath?: string;
  selectors?: SiteSelectors;
}

const DEFAULT_SELECTORS: Required<SiteSelectors> = {
  loginEmail: 'input[type="email"], input[name="email"]',
  loginPassword: 'input[type="password"], input[name="password"]',
  loginSubmit: 'button[type="submit"], button[name="login"]',
  challenge: '#challenge-form, #challenge-stage, #cf-challenge-running',
  accessDenied: '[data-access-denied], .access-denied',
  captcha: '#challenge-form, #challenge-stage, iframe[src*="challenges.cloudflare.com"]',
};

export function loadSiteConfig(configPath = PATHS.siteConfig): SiteConfig {
  if (!fs.existsSync(configPath)) {
    throw new Error(
      `Missing site config at ${configPath}. Create .local/seed/market/site.json (see example in tools/seed).`,
    );
  }
  const raw = JSON.parse(fs.readFileSync(configPath, 'utf8')) as SiteConfig;
  if (!raw.baseUrl || typeof raw.baseUrl !== 'string') {
    throw new Error('site.json must include a string baseUrl');
  }
  return {
    ...raw,
    selectors: { ...DEFAULT_SELECTORS, ...raw.selectors },
  };
}

export function resolveCredentialsPath(config: SiteConfig): string | null {
  if (!config.credentialsPath) return null;
  return path.isAbsolute(config.credentialsPath)
    ? config.credentialsPath
    : path.resolve(REPO_ROOT, config.credentialsPath);
}

export function getSelectors(config: SiteConfig): Required<SiteSelectors> {
  return { ...DEFAULT_SELECTORS, ...config.selectors };
}
