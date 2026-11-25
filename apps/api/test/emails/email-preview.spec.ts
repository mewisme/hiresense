import { expect, test, type Page } from '@playwright/test';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { QA_DIR } from './playwright.config';

interface ManifestEntry {
  id: string;
  edge: boolean;
  htmlFile: string;
}

const manifest = JSON.parse(
  readFileSync(join(QA_DIR, 'manifest.json'), 'utf8'),
) as ManifestEntry[];
const SCREENSHOTS = join(QA_DIR, 'screenshots');
const SCREENSHOT_IDS = new Set([
  'verification-vi',
  'application-offer-vi',
  'application-rejected-en',
  'interview-rescheduled-vi',
  'processing-failed-en',
  'long-content-vi',
  'missing-optional-en',
]);
mkdirSync(SCREENSHOTS, { recursive: true });

async function audit(page: Page) {
  return page.evaluate(() => {
    const parse = (value: string): [number, number, number, number] => {
      const m = value.match(/rgba?\(([^)]+)\)/);
      if (!m) return [0, 0, 0, 0];
      const p = m[1]!
        .split(/[ ,/]+/)
        .filter(Boolean)
        .map(Number);
      return [p[0]!, p[1]!, p[2]!, p[3] ?? 1];
    };
    const luminance = ([r, g, b]: number[]) => {
      const f = (v: number) => {
        const s = v / 255;
        return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      return 0.2126 * f(r!) + 0.7152 * f(g!) + 0.0722 * f(b!);
    };
    const backgroundOf = (el: Element) => {
      for (let node: Element | null = el; node; node = node.parentElement) {
        const c = parse(getComputedStyle(node).backgroundColor);
        if (c[3] > 0) return c;
      }
      return parse(getComputedStyle(document.body).backgroundColor);
    };

    const lowContrast: string[] = [];
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_TEXT,
    );
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const el = n.parentElement;
      if (!el || !n.textContent?.trim()) continue;
      const style = getComputedStyle(el);
      if (style.display === 'none' || el.closest('[data-skip-in-text]'))
        continue;
      const fg = parse(style.color);
      const bg = backgroundOf(el);
      const a = luminance(fg);
      const b = luminance(bg);
      const ratio = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      if (ratio < 4.5)
        lowContrast.push(
          `${n.textContent.trim().slice(0, 40)} ${ratio.toFixed(2)}`,
        );
    }

    const links = [...document.querySelectorAll('a')];
    const buttons = links.filter(
      (a) => getComputedStyle(a).display === 'inline-block',
    );
    return {
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      h1: document.querySelectorAll('h1').length,
      lang: document.documentElement.lang,
      relativeHrefs: links
        .map((a) => a.getAttribute('href') ?? '')
        .filter((h) => !/^https?:\/\//.test(h)),
      emptyLinks: links.filter((a) => !(a.textContent ?? '').trim()).length,
      images: document.querySelectorAll('img').length,
      clippedCtas: buttons.filter((a) => {
        const r = a.getBoundingClientRect();
        return r.left < 0 || r.right > window.innerWidth;
      }).length,
      lowContrast,
    };
  });
}

function expectHealthy(result: Awaited<ReturnType<typeof audit>>) {
  expect(result.overflow).toBeLessThanOrEqual(0);
  expect(result.h1).toBe(1);
  expect(result.lang).toMatch(/^(vi|en)$/);
  expect(result.relativeHrefs).toEqual([]);
  expect(result.emptyLinks).toBe(0);
  expect(result.images).toBe(0);
  expect(result.clippedCtas).toBe(0);
  expect(result.lowContrast).toEqual([]);
}

for (const entry of manifest) {
  const widths = entry.edge ? [320, 390, 1440] : [390, 1440];
  for (const scheme of ['light', 'dark'] as const) {
    for (const width of widths) {
      test(`${entry.id} ${scheme} ${width}px`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: scheme });
        await page.setViewportSize({ width, height: 900 });
        await page.goto(pathToFileURL(join(QA_DIR, entry.htmlFile)).toString());
        expectHealthy(await audit(page));
        if (SCREENSHOT_IDS.has(entry.id)) {
          await page.screenshot({
            path: join(SCREENSHOTS, `${entry.id}-${scheme}-${width}.png`),
            fullPage: true,
          });
        }
      });
    }
  }

  test(`${entry.id} stays readable with style blocks removed`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(pathToFileURL(join(QA_DIR, entry.htmlFile)).toString());
    await page.evaluate(() =>
      document.querySelectorAll('style').forEach((s) => s.remove()),
    );
    expectHealthy(await audit(page));
  });
}
