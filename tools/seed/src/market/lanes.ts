import { log } from '../log.js';
import type { FetchLane } from './fetcher.js';
import { RequestGovernor } from './governor.js';
import { createFamilyHttpClient } from './http-client.js';

export interface LaneRates {
  rate: number;
  minRate: number;
  maxRate: number;
}

/**
 * One request lane per reachable IP family. The site rate-limits IPv4 and IPv6 separately,
 * so a dual-stack host can pace each family at the full per-address rate. A family without
 * a route (common for IPv6) is skipped; an empty result means "use the single default lane".
 */
export async function buildLanes(baseUrl: string, rates: LaneRates): Promise<FetchLane[]> {
  const lanes: FetchLane[] = [];
  for (const family of [4, 6] as const) {
    const http = createFamilyHttpClient(family);
    try {
      const res = await http.get(`${baseUrl.replace(/\/+$/, '')}/robots.txt`, {
        timeout: 10_000,
        maxRedirects: 2,
      });
      if (res.status() >= 500) throw new Error(`HTTP ${res.status()}`);
      lanes.push({
        name: `v${family}`,
        http,
        governor: new RequestGovernor({
          initialRate: rates.rate,
          minRate: rates.minRate,
          maxRate: rates.maxRate,
          baseCooldownMs: 15_000,
          maxCooldownMs: 300_000,
        }),
      });
      log('ok', `IPv${family} lane ready`);
    } catch (err) {
      log(
        'info',
        `IPv${family} lane unavailable: ${err instanceof Error ? err.message.split('\n')[0] : String(err)}`,
      );
    }
  }
  return lanes;
}
