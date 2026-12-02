import fs from 'node:fs';
import path from 'node:path';

export type FailureEvent =
  'failure' | 'fatal' | 'throttled' | 'http_fallback' | 'asset_failure' | 'crash';

export interface FailureEntry {
  event: FailureEvent;
  kind: 'job' | 'company' | 'listing' | 'asset' | 'run';
  id?: string;
  url?: string;
  finalUrl?: string;
  attempt?: number;
  willRetry?: boolean;
  /** CrawlFailure code (PARSE_FAILED, SELECTOR_DRIFT, ...) or the error class name. */
  code?: string;
  message: string;
  stack?: string;
  /** How the page was fetched: plain HTTP or the browser fallback. */
  via?: 'http' | 'browser';
  httpStatus?: number;
  /** Path of the saved HTML (extraction failures) to replay the extractor offline. */
  snapshot?: string;
  hint?: string;
}

/** Sink the crawl engine reports to; implemented by {@link FailureLog}. */
export interface FailureSink {
  record(entry: FailureEntry): void;
  saveSnapshot(kind: string, id: string, html: string): string | null;
}

const MAX_SNAPSHOTS_PER_RUN = 300;

/**
 * Persistent crawl diagnostics under <v2>/logs:
 *   failures.jsonl                  one JSON object per failure/fallback/throttle (appended across runs)
 *   crawl-<runId>.log               everything printed to stderr during the run
 *   snapshots/<kind>-<id>-<runId>.html  the fetched HTML of pages whose extraction failed
 */
export class FailureLog implements FailureSink {
  readonly failuresFile: string;
  readonly snapshotDir: string;
  private snapshots = 0;
  private readonly snapshotted = new Set<string>();

  constructor(
    readonly dir: string,
    readonly runId: string,
  ) {
    this.failuresFile = path.join(dir, 'failures.jsonl');
    this.snapshotDir = path.join(dir, 'snapshots');
    fs.mkdirSync(this.snapshotDir, { recursive: true });
  }

  record(entry: FailureEntry): void {
    const line = JSON.stringify({ ts: new Date().toISOString(), runId: this.runId, ...entry });
    try {
      fs.appendFileSync(this.failuresFile, `${line}\n`);
    } catch {
      // Diagnostics must never take the crawl down.
    }
  }

  saveSnapshot(kind: string, id: string, html: string): string | null {
    const key = `${kind}:${id}`;
    if (this.snapshotted.has(key) || this.snapshots >= MAX_SNAPSHOTS_PER_RUN) return null;
    const file = path.join(
      this.snapshotDir,
      `${kind}-${id.replace(/[^\w.-]+/g, '_')}-${this.runId}.html`,
    );
    try {
      fs.writeFileSync(file, html);
    } catch {
      return null;
    }
    this.snapshotted.add(key);
    this.snapshots += 1;
    return file;
  }
}
