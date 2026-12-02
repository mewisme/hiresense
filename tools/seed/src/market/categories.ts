import fs from 'node:fs';

import type { BrowserContext } from 'playwright-core';

import { log } from '../log.js';
import { PATHS } from '../paths.js';
import { CrawlFailure } from './failure.js';
import { RequestGovernor } from './governor.js';
import type { SiteConfig } from './site-config.js';
import { atomicWriteJson } from './storage.js';

export interface CategoryNode {
  id: number;
  name: string;
  level: 1 | 2 | 3;
  childIds: number[];
}

export interface CategoryTarget {
  key: string;
  l1: number;
  l2: number;
  l3: number;
}

export interface ParsedCategoryTree {
  nodes: Map<number, CategoryNode>;
  targets(mode: 'first' | 'all'): CategoryTarget[];
}

function drift(message: string): never {
  throw new CrawlFailure('SELECTOR_DRIFT', message);
}

/** Validate the `/job-family-category/get-all` payload and expose crawl targets. */
export function parseCategoryTree(json: unknown): ParsedCategoryTree {
  const list = (json as { data?: { list_categories?: unknown } } | null)?.data?.list_categories;
  if (!Array.isArray(list) || list.length < 100) {
    drift('category tree is missing or has fewer than 100 entries');
  }
  const nodes = new Map<number, CategoryNode>();
  const order: number[] = [];
  for (const raw of list as Array<Record<string, unknown>>) {
    const { id, name, level, children_ids: childIds } = raw ?? {};
    if (
      typeof id !== 'number' ||
      typeof name !== 'string' ||
      (level !== 1 && level !== 2 && level !== 3) ||
      !Array.isArray(childIds) ||
      !childIds.every((c) => typeof c === 'number')
    ) {
      drift(`category node has an unexpected shape: ${JSON.stringify(raw).slice(0, 120)}`);
    }
    if (nodes.has(id as number)) drift(`duplicate category id ${String(id)}`);
    nodes.set(id as number, {
      id: id as number,
      name: name as string,
      level: level as 1 | 2 | 3,
      childIds: childIds as number[],
    });
    order.push(id as number);
  }
  for (const node of nodes.values()) {
    for (const childId of node.childIds) {
      const child = nodes.get(childId);
      if (!child || child.level !== node.level + 1) {
        drift(`category ${node.id} has invalid child ${childId}`);
      }
    }
  }

  const paths: CategoryTarget[] = [];
  for (const l1Id of order) {
    const l1 = nodes.get(l1Id)!;
    if (l1.level !== 1) continue;
    for (const l2Id of l1.childIds) {
      for (const l3Id of nodes.get(l2Id)!.childIds) {
        paths.push({ key: `${l1Id}/${l2Id}/${l3Id}`, l1: l1Id, l2: l2Id, l3: l3Id });
      }
    }
  }

  return {
    nodes,
    targets(mode) {
      if (mode === 'all') return paths.map((p) => ({ ...p }));
      const seen = new Set<number>();
      const first: CategoryTarget[] = [];
      for (const p of paths) {
        if (seen.has(p.l3)) continue;
        seen.add(p.l3);
        first.push({ ...p });
      }
      return first;
    },
  };
}

/**
 * Load the category tree from disk, or fetch it once through the browser
 * (the site loads it by XHR on any listing page). Network is skipped when the file exists.
 */
export async function loadOrFetchCategoryTree(
  context: BrowserContext,
  config: SiteConfig,
  governor: RequestGovernor,
  refresh: boolean,
  signal?: AbortSignal,
): Promise<unknown> {
  if (!refresh && fs.existsSync(PATHS.categories)) {
    return JSON.parse(fs.readFileSync(PATHS.categories, 'utf8')) as unknown;
  }
  return fetchCategoryTree(context, config, governor, signal);
}

export async function fetchCategoryTree(
  context: BrowserContext,
  config: SiteConfig,
  governor: RequestGovernor,
  signal?: AbortSignal,
): Promise<unknown> {
  await governor.acquire(signal);
  const page = await context.newPage();
  try {
    const responsePromise = page.waitForResponse(
      (r) => r.url().includes('/job-family-category/get-all') && r.status() === 200,
      { timeout: 60_000 },
    );
    const base = config.baseUrl.replace(/\/+$/, '');
    await page.goto(`${base}/tim-viec-lam-moi-nhat`, { waitUntil: 'domcontentloaded' });
    const json = (await (await responsePromise).json()) as {
      data?: { list_categories?: Array<Record<string, unknown>> };
    };
    parseCategoryTree(json);
    for (const node of json.data!.list_categories!) delete node.keywords;
    atomicWriteJson(PATHS.categories, json);
    log('ok', `category tree saved (${json.data!.list_categories!.length} nodes)`);
    return json;
  } finally {
    await page.close().catch(() => undefined);
  }
}
