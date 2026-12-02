import fs from 'node:fs';

import { log } from '../log.js';
import { PATHS } from '../paths.js';
import { CrawlFailure } from './failure.js';
import { createFamilyHttpClient } from './http-client.js';
import { fold } from './provinces.js';
import { atomicWriteJson } from './storage.js';

/** Provinces TopCV lists outside Vietnam (no country code). */
const FOREIGN_PROVINCE_IDS = new Set([100, 10001, 10002]);

export interface LocationNode {
  id: number;
  /** 0 for provinces. */
  parent: number;
  name: string;
  shortName: string;
  nameWithPrefix: string;
  alias: string;
  deprecated: boolean;
  /** For provinces: the province this one is merged into (its own id when current). */
  newProvinceId: number | null;
}

export type LocationKind = 'PROVINCE' | 'DISTRICT' | 'WARD';

export interface LocationPlanRow extends LocationNode {
  kind: LocationKind;
  countryCode: string | null;
}

interface RawLocation {
  id?: unknown;
  parent?: unknown;
  name?: unknown;
  short_name?: unknown;
  name_with_prefix?: unknown;
  alias?: unknown;
  deprecated?: unknown;
  new_province_id?: unknown;
}

/** Validate TopCV's `/get-all-list-location` payload and keep only the fields we store. */
export function parseLocationList(json: unknown): LocationNode[] {
  const list = (json as { data?: { listLocation?: unknown } } | null)?.data?.listLocation;
  if (!Array.isArray(list) || list.length < 500) {
    throw new CrawlFailure('SELECTOR_DRIFT', 'location list missing or too small');
  }
  const nodes: LocationNode[] = [];
  const ids = new Set<number>();
  for (const item of list as RawLocation[]) {
    if (
      typeof item?.id !== 'number' ||
      typeof item.parent !== 'number' ||
      typeof item.name !== 'string' ||
      typeof item.short_name !== 'string' ||
      typeof item.name_with_prefix !== 'string' ||
      typeof item.alias !== 'string'
    ) {
      throw new CrawlFailure(
        'SELECTOR_DRIFT',
        `unexpected location entry ${JSON.stringify(item)?.slice(0, 120)}`,
      );
    }
    ids.add(item.id);
    nodes.push({
      id: item.id,
      parent: item.parent,
      name: item.name,
      shortName: item.short_name,
      nameWithPrefix: item.name_with_prefix,
      alias: item.alias,
      deprecated: item.deprecated === 1 || item.deprecated === true,
      newProvinceId: typeof item.new_province_id === 'number' ? item.new_province_id : null,
    });
  }
  for (const node of nodes) {
    if (node.parent !== 0 && !ids.has(node.parent)) {
      throw new CrawlFailure(
        'SELECTOR_DRIFT',
        `location ${node.id} has unknown parent ${node.parent}`,
      );
    }
  }
  return nodes;
}

/** Classify nodes: parent 0 is a province; below it deprecated entries are districts, the rest wards. */
export function planLocationRows(nodes: LocationNode[]): LocationPlanRow[] {
  const foreign = new Set<number>();
  for (const node of nodes)
    if (node.parent === 0 && FOREIGN_PROVINCE_IDS.has(node.id)) foreign.add(node.id);
  return nodes
    .map((node) => ({
      ...node,
      kind: (node.parent === 0
        ? 'PROVINCE'
        : node.deprecated
          ? 'DISTRICT'
          : 'WARD') as LocationKind,
      countryCode: foreign.has(node.parent === 0 ? node.id : node.parent) ? null : 'VN',
    }))
    .sort((a, b) => a.id - b.id);
}

export interface LocationDbRow {
  id: bigint;
  kind: string;
  parentId: bigint | null;
  mergedIntoId: bigint | null;
  name: string;
}

export interface LocationIndex {
  provinceByKey: Map<string, bigint>;
  /** `${provinceId}|${folded ward name}`; null when two wards of a province share the name. */
  wardByKey: Map<string, bigint | null>;
}

export function buildLocationIndex(rows: LocationDbRow[]): LocationIndex {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const provinceByKey = new Map<string, bigint>();
  const currentProvince = (row: LocationDbRow): bigint => {
    let at = row;
    for (let hops = 0; at.mergedIntoId != null && hops < 5; hops += 1) {
      const next = byId.get(at.mergedIntoId);
      if (!next) break;
      at = next;
    }
    return at.id;
  };
  for (const row of rows) {
    if (row.kind === 'PROVINCE') provinceByKey.set(fold(row.name), currentProvince(row));
  }
  const wardByKey = new Map<string, bigint | null>();
  for (const row of rows) {
    if (row.kind !== 'WARD' || row.parentId == null) continue;
    const key = `${row.parentId}|${fold(row.name)}`;
    wardByKey.set(key, wardByKey.has(key) ? null : row.id);
  }
  return { provinceByKey, wardByKey };
}

/** Province and ward ids for a normalized job location (region = province name, ward = ward text). */
export function resolveLocationIds(
  index: LocationIndex,
  region: string | null,
  ward: string | null,
): { provinceId: bigint | null; wardId: bigint | null } {
  const provinceId = region ? (index.provinceByKey.get(fold(region)) ?? null) : null;
  const wardId =
    provinceId != null && ward
      ? (index.wardByKey.get(`${provinceId}|${fold(ward)}`) ?? null)
      : null;
  return { provinceId, wardId };
}

export function loadLocationList(): LocationNode[] | null {
  if (!fs.existsSync(PATHS.locations)) return null;
  return parseLocationList(JSON.parse(fs.readFileSync(PATHS.locations, 'utf8')));
}

/**
 * Download the location list once (plain HTTP, small compared to a job page) and keep a
 * slimmed copy in state/locations.json. An existing file is never replaced.
 */
export async function ensureLocationList(
  baseUrl: string,
  beforeRequest?: () => Promise<void>,
): Promise<boolean> {
  if (fs.existsSync(PATHS.locations)) return true;
  const http = createFamilyHttpClient(4);
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await beforeRequest?.();
      const res = await http.get(`${baseUrl.replace(/\/+$/, '')}/get-all-list-location`, {
        timeout: 60_000,
      });
      if (res.status() !== 200) throw new Error(`HTTP ${res.status()}`);
      const nodes = parseLocationList(JSON.parse(await res.text()));
      atomicWriteJson(PATHS.locations, {
        data: {
          listLocation: nodes.map((n) => ({
            id: n.id,
            parent: n.parent,
            name: n.name,
            short_name: n.shortName,
            name_with_prefix: n.nameWithPrefix,
            alias: n.alias,
            deprecated: n.deprecated ? 1 : 0,
            new_province_id: n.newProvinceId,
          })),
        },
      });
      log('ok', `location list saved (${nodes.length} entries)`);
      return true;
    } catch (err) {
      log(
        'warn',
        `location list attempt ${attempt}/3 failed: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  log('warn', 'location list unavailable; jobs will be imported without province/ward links');
  return false;
}
