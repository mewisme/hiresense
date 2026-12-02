#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

import { log } from './log.js';
import { REPO_ROOT } from './paths.js';
import type { CrawlOptions } from './market/crawl.js';
import type { ImportOptions } from './market/import.js';

// Command modules are imported lazily: the crawl command must run on a machine that has
// only tools/seed (no apps/api), while import/coverage/database need the API sources.

function parseArgs(argv: string[]) {
  const flags = new Map<string, string | boolean>();
  const positionals: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (!arg.startsWith('--')) {
      positionals.push(arg);
      continue;
    }
    const key = arg.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      flags.set(key, true);
    } else {
      flags.set(key, next);
      i += 1;
    }
  }
  return { flags, positionals };
}

function num(flags: Map<string, string | boolean>, key: string): number | undefined {
  const v = flags.get(key);
  if (v == null || v === true) return undefined;
  return Number(v);
}

function str(flags: Map<string, string | boolean>, key: string): string | undefined {
  const v = flags.get(key);
  return typeof v === 'string' ? v : undefined;
}

async function cmdCrawl(flags: Map<string, string | boolean>) {
  const l1 = str(flags, 'l1');
  const priorityL1 = str(flags, 'priority-l1');
  const rate = num(flags, 'rate') ?? 0.35;
  const opts: CrawlOptions = {
    stage: 'all',
    maxTabs: num(flags, 'max-tabs') ?? 2,
    rate,
    // The governor adapts between these bounds on 429s and sustained success.
    minRate: rate / 3,
    maxRate: (rate * 5) / 3,
    l1: l1 ? l1.split(',').map((s) => Number(s.trim())) : undefined,
    paths: 'auto',
    priorityL1: priorityL1 ? priorityL1.split(',').map((s) => Number(s.trim())) : undefined,
    priorityJobs: num(flags, 'priority-jobs'),
    maxJobs: num(flags, 'max-jobs'),
    headed: flags.has('headed'),
    verbose: flags.has('verbose'),
    auth: 'off',
    challengeTimeoutMs: 600_000,
    skipFailed: false,
    refreshCategories: false,
  };
  const { runCrawl } = await import('./market/crawl.js');
  const result = await runCrawl(opts);
  // Human summary is on stderr; keep a compact JSON line on stdout for scripts.
  console.log(JSON.stringify({ exitCode: result.exitCode, counters: result.counters }));
  process.exitCode = result.exitCode;
}

function importOptions(flags: Map<string, string | boolean>): ImportOptions {
  return {
    maxJobs: num(flags, 'max-jobs'),
    dryRun: flags.has('dry-run'),
    closeExpired: flags.has('close-expired'),
  };
}

async function cmdNormalize() {
  const { runNormalize } = await import('./market/normalize.js');
  const report = runNormalize();
  console.log(
    JSON.stringify({
      outputs: report.outputs,
      invalid: report.invalid,
      missingCompany: report.missingCompany,
    }),
  );
}

async function cmdApply(flags: Map<string, string | boolean>) {
  // Resolve batch options before touching any file or database.
  const options = importOptions(flags);
  const { resolveSeedBatchOptions } = await import('./market/batch.js');
  const { runImport } = await import('./market/import.js');
  resolveSeedBatchOptions(options);
  await cmdNormalize();
  console.log(JSON.stringify(await runImport(options)));
}

async function cmdCoverage() {
  const { runCoverage } = await import('./market/coverage.js');
  console.log(JSON.stringify(await runCoverage(), null, 2));
}

/** Demo seed (apps/api/prisma/seed.ts), then the market import when normalized data exists. */
async function cmdDatabase(flags: Map<string, string | boolean>) {
  const options = importOptions(flags);
  const { resolveSeedBatchOptions } = await import('./market/batch.js');
  const { hasNormalizedData, runImport, runLocationsImport } = await import('./market/import.js');
  const { batchSize, batchDelayMs } = resolveSeedBatchOptions(options);
  if (options.dryRun) {
    log('info', 'Dry run: demo seed skipped (it always writes to the database)');
  } else {
    const apiDir = path.join(REPO_ROOT, 'apps', 'api');
    const apiRequire = createRequire(path.join(apiDir, 'package.json'));
    const result = spawnSync(
      process.execPath,
      [apiRequire.resolve('ts-node/dist/bin.js'), '--transpile-only', 'prisma/seed.ts'],
      {
        cwd: apiDir,
        env: {
          ...process.env,
          OPS_SEED_BATCH_SIZE: String(batchSize),
          OPS_SEED_BATCH_DELAY_MS: String(batchDelayMs),
        },
        stdio: 'inherit',
      },
    );
    if (result.error) throw result.error;
    if (result.status !== 0) throw new Error('Demo seed failed');
  }
  console.log(JSON.stringify(await runLocationsImport({ dryRun: options.dryRun })));
  if (!hasNormalizedData()) {
    log('info', 'No normalized market data found; only demo data and locations were seeded');
    return;
  }
  console.log(JSON.stringify(await runImport(options)));
}

async function main() {
  const { flags, positionals } = parseArgs(process.argv.slice(2));
  const cmd = positionals[0];
  switch (cmd) {
    case 'crawl':
      await cmdCrawl(flags);
      break;
    case 'apply':
      await cmdApply(flags);
      break;
    case 'database':
      await cmdDatabase(flags);
      break;
    case 'locations': {
      const { runLocationsImport } = await import('./market/import.js');
      console.log(JSON.stringify(await runLocationsImport({ dryRun: flags.has('dry-run') })));
      break;
    }
    case 'coverage':
      await cmdCoverage();
      break;
    default:
      console.error(
        'Usage: cli.ts <crawl|apply|database|locations|coverage>\n' +
          '  crawl:           [--rate 0.35] [--max-tabs 2] [--l1 1,257] [--priority-l1 257 [--priority-jobs 500]] [--max-jobs N] [--headed] [--verbose]\n' +
          '  apply/database:  [--max-jobs N] [--dry-run] [--close-expired]\n' +
          '  locations:       [--dry-run]  (fills the locations table only)',
      );
      process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
});
