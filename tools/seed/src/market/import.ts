import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as pause } from 'node:timers/promises';

import { PrismaPg } from '@prisma/adapter-pg';
import * as argon2 from 'argon2';

import { resolveDatabaseUrl } from '../../../../apps/api/src/config/database.config.js';
import {
  assertDemoSeedAllowed,
  ensureDemoUser,
} from '../../../../apps/api/src/config/demo-seed-guard.js';
import { PrismaClient } from '../../../../apps/api/src/generated/prisma/client.js';
import { log, startSeedProgress } from '../log.js';
import { ensureMarketDirs, PATHS, REPO_ROOT } from '../paths.js';
import { resolveSeedBatchOptions, type SeedBatchOptions } from './batch.js';
import { parseCategoryTree, type ParsedCategoryTree } from './categories.js';
import { ensureLocationList, loadLocationList, type LocationNode } from './locations.js';
import { loadSiteConfig } from './site-config.js';
import type { LocationIndex } from './locations.js';
import {
  dryRunCompanyBatch,
  dryRunJobBatch,
  importCategories,
  importLocations,
  importCompanyBatch,
  importJobBatch,
  type ImportReport,
} from './import-batch.js';
import {
  SOURCE,
  isNormalizedCompanyV2,
  isNormalizedJobV2,
  type NormalizedCompanyV2,
  type NormalizedJobV2,
} from './schema.js';
import { writeReport } from './storage.js';

export type { ImportReport } from './import-batch.js';

const DEMO_PASSWORD = 'Password123!';
const ADMIN_EMAIL = 'admin@hiresense.life';
const TX_OPTIONS = { maxWait: 10_000, timeout: 120_000 } as const;

export interface ImportOptions extends SeedBatchOptions {
  maxJobs?: number;
  dryRun?: boolean;
  report?: boolean;
  closeExpired?: boolean;
}

export function normalizedCompaniesFile(): string {
  return path.join(PATHS.normalized, 'companies.ndjson');
}

export function hasNormalizedData(): boolean {
  return fs.existsSync(normalizedCompaniesFile());
}

function jobShardFiles(): string[] {
  if (!fs.existsSync(PATHS.normalized)) return [];
  return fs
    .readdirSync(PATHS.normalized)
    .filter((name) => /^jobs-\d{5}\.ndjson$/.test(name))
    .sort()
    .map((name) => path.join(PATHS.normalized, name));
}

async function* readNdjson(file: string): AsyncGenerator<unknown> {
  const lines = createInterface({
    input: fs.createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of lines) {
    if (!line.trim()) continue;
    try {
      yield JSON.parse(line);
    } catch {
      yield undefined;
    }
  }
}

function countLines(file: string): number {
  let count = 0;
  const data = fs.readFileSync(file);
  for (const byte of data) if (byte === 0x0a) count += 1;
  return count;
}

async function* iterJobs(
  limit: number | undefined,
  counters: { invalid: number },
): AsyncGenerator<NormalizedJobV2> {
  let yielded = 0;
  for (const file of jobShardFiles()) {
    for await (const row of readNdjson(file)) {
      if (limit != null && yielded >= limit) return;
      if (isNormalizedJobV2(row)) {
        yielded += 1;
        yield row;
      } else {
        counters.invalid += 1;
      }
    }
  }
}

async function* iterCompanies(
  only: Set<string> | null,
  counters: { invalid: number },
): AsyncGenerator<NormalizedCompanyV2> {
  for await (const row of readNdjson(normalizedCompaniesFile())) {
    if (!isNormalizedCompanyV2(row)) {
      counters.invalid += 1;
      continue;
    }
    if (only && !only.has(row.externalCompanyId)) continue;
    yield row;
  }
}

async function* batches<T>(source: AsyncGenerator<T>, size: number): AsyncGenerator<T[]> {
  let current: T[] = [];
  for await (const item of source) {
    current.push(item);
    if (current.length >= size) {
      yield current;
      current = [];
    }
  }
  if (current.length) yield current;
}

function loadCategoryTree(): ParsedCategoryTree | null {
  if (!fs.existsSync(PATHS.categories)) return null;
  return parseCategoryTree(JSON.parse(fs.readFileSync(PATHS.categories, 'utf8')));
}

/** Upload logos/covers through the API's configured storage provider (BACKEND_STORAGE_PROVIDER). */
function importCompanyAssets(adminId: bigint): void {
  const apiDir = path.join(REPO_ROOT, 'apps', 'api');
  const apiRequire = createRequire(path.join(apiDir, 'package.json'));
  const result = spawnSync(
    process.execPath,
    [
      apiRequire.resolve('ts-node/dist/bin.js'),
      '--transpile-only',
      'prisma/import-company-assets.ts',
      '--companies',
      normalizedCompaniesFile(),
      '--admin-id',
      String(adminId),
    ],
    { cwd: apiDir, env: process.env, stdio: 'inherit' },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error('Company asset import failed');
}

/**
 * Fill the `locations` table (provinces, deprecated districts, wards). Downloads the list once
 * when the local copy is missing; safe to repeat (rows are keyed by source id).
 */
export async function runLocationsImport(
  opts: { dryRun?: boolean } = {},
): Promise<{ entries: number; dryRun: boolean }> {
  const connectionString = resolveDatabaseUrl();
  if (!connectionString && !opts.dryRun) {
    throw new Error('DATABASE_URL or BACKEND_DATABASE_* connection variables are required');
  }
  ensureMarketDirs();
  await ensureLocationList(loadSiteConfig().baseUrl);
  const nodes = loadLocationList();
  if (!nodes) throw new Error(`Location list unavailable at ${PATHS.locations}`);
  const dryRun = opts.dryRun ?? false;
  if (!dryRun) {
    const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
    try {
      const index = await prisma.$transaction((tx) => importLocations(tx, nodes), TX_OPTIONS);
      log('info', `Locations: ${nodes.length} entries, ${index.provinceByKey.size} province names`);
    } finally {
      await prisma.$disconnect();
    }
  }
  return { entries: nodes.length, dryRun };
}

export async function runImport(opts: ImportOptions = {}): Promise<ImportReport> {
  // Resolve before opening a connection or doing any database mutation.
  const { batchSize, batchDelayMs } = resolveSeedBatchOptions(opts);
  const connectionString = resolveDatabaseUrl();
  if (!connectionString) {
    throw new Error('DATABASE_URL or BACKEND_DATABASE_* connection variables are required');
  }
  if (!hasNormalizedData()) {
    throw new Error(
      'No normalized data found. Run `pnpm seed:market:apply` (it normalizes first).',
    );
  }
  const dryRun = opts.dryRun ?? false;
  // Demo identities are created on a real run: fail before any fetch/import/write.
  if (!dryRun) assertDemoSeedAllowed(connectionString);
  const closeExpired = opts.closeExpired ?? false;
  const now = new Date();
  const counters = { invalid: 0 };

  const locationNodes: LocationNode[] | null = loadLocationList();
  const tree = loadCategoryTree();
  if (!tree && !dryRun) {
    throw new Error(
      `Category tree not found at ${PATHS.categories}; run \`pnpm seed:market:crawl\`.`,
    );
  }

  // With --max-jobs only the companies of the selected jobs are imported.
  let limitCompanies: Set<string> | null = null;
  if (opts.maxJobs != null) {
    limitCompanies = new Set();
    for await (const job of iterJobs(opts.maxJobs, { invalid: 0 })) {
      limitCompanies.add(job.externalCompanyId);
    }
  }
  const totalLines = jobShardFiles().reduce((sum, file) => sum + countLines(file), 0);
  const totalJobs = Math.min(totalLines, opts.maxJobs ?? totalLines);
  log(
    'info',
    `Market import: jobs=${totalJobs} batchSize=${batchSize} batchDelayMs=${batchDelayMs} dryRun=${dryRun} closeExpired=${closeExpired}`,
  );

  const report: ImportReport = {
    selected: 0,
    invalid: 0,
    createdCompanies: 0,
    reusedCompanies: 0,
    createdJobs: 0,
    reusedJobs: 0,
    newVersions: 0,
    unchanged: 0,
    closed: 0,
    skillsUpserted: 0,
    unknownCategories: 0,
    skippedNoCompany: 0,
    dryRun,
  };
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
  const progress = startSeedProgress(dryRun ? 'Market dry run' : 'Market import', totalJobs);
  const companyIdByExternal = new Map<string, bigint>();
  const plannedCompanies = new Set<string>();

  try {
    progress.current('Preparing admin account');
    const admin = dryRun ? null : await upsertAdmin(prisma);

    let categoryIdByExternal = new Map<number, bigint>();
    if (tree && !dryRun) {
      progress.current('Importing category tree');
      categoryIdByExternal = await prisma.$transaction(
        (tx) => importCategories(tx, tree),
        TX_OPTIONS,
      );
      log('info', `Categories: ${categoryIdByExternal.size} nodes`);
    }

    let locationIndex: LocationIndex | undefined;
    if (locationNodes && !dryRun) {
      progress.current('Importing locations');
      locationIndex = await prisma.$transaction(
        (tx) => importLocations(tx, locationNodes),
        TX_OPTIONS,
      );
      log(
        'info',
        `Locations: ${locationNodes.length} entries, ${locationIndex.provinceByKey.size} province names`,
      );
    } else if (!locationNodes) {
      log(
        'warn',
        `No location list at ${PATHS.locations}; job locations will not be linked to provinces/wards (run the crawl once to download it)`,
      );
    }

    // Companies (each batch commits on its own).
    let companyCount = 0;
    let anyAssets = false;
    for await (const batch of batches(iterCompanies(limitCompanies, counters), batchSize)) {
      progress.current(`companies batch of ${batch.length} (done ${companyCount})`);
      if (dryRun) {
        await dryRunCompanyBatch(prisma, batch, report, companyIdByExternal, plannedCompanies);
      } else {
        const result = await prisma.$transaction(
          (tx) => importCompanyBatch(tx, admin!.id, batch, report, companyIdByExternal),
          TX_OPTIONS,
        );
        if (result.withAssets > 0) anyAssets = true;
      }
      companyCount += batch.length;
      if (batchDelayMs > 0) await pause(batchDelayMs);
    }
    log(
      'info',
      `Companies: processed=${companyCount} created=${report.createdCompanies} reused=${report.reusedCompanies}`,
    );

    // Jobs reference companies that were imported in an earlier run too.
    const knownCompanies = await prisma.companySource.findMany({
      where: { source: SOURCE },
      select: { companyId: true, externalId: true },
    });
    for (const row of knownCompanies) companyIdByExternal.set(row.externalId, row.companyId);

    if (!dryRun && anyAssets) {
      progress.current('Uploading company logos and covers');
      importCompanyAssets(admin!.id);
    }

    // Jobs.
    const knownCategoryIds = tree ? new Set(tree.nodes.keys()) : null;
    let completed = 0;
    for await (const batch of batches(iterJobs(opts.maxJobs, counters), batchSize)) {
      report.selected += batch.length;
      progress.current(`jobs batch of ${batch.length}`);
      if (dryRun) {
        await dryRunJobBatch(
          prisma,
          batch,
          { companyIdByExternal, plannedCompanies, knownCategoryIds, closeExpired, now },
          report,
        );
      } else {
        await prisma.$transaction(
          (tx) =>
            importJobBatch(
              tx,
              {
                adminId: admin!.id,
                companyIdByExternal,
                categoryIdByExternal,
                locations: locationIndex,
                closeExpired,
                now,
              },
              batch,
              report,
            ),
          TX_OPTIONS,
        );
      }
      completed += batch.length;
      progress.advance(batch.length);
      log(
        'info',
        `Batch: completed=${completed}/${totalJobs} jobsCreated=${report.createdJobs} jobsReused=${report.reusedJobs} versions=${report.newVersions} unchanged=${report.unchanged} closed=${report.closed} skills=${report.skillsUpserted} unknownCategories=${report.unknownCategories} noCompany=${report.skippedNoCompany}`,
      );
      if (completed < totalJobs && batchDelayMs > 0) await pause(batchDelayMs);
    }
    report.invalid = counters.invalid;
    if (opts.report !== false) writeReport(report);
    progress.finish();
    return report;
  } finally {
    progress.stop();
    await prisma.$disconnect();
  }
}

async function upsertAdmin(prisma: PrismaClient) {
  const passwordHash = await argon2.hash(DEMO_PASSWORD, { type: argon2.argon2id });
  return ensureDemoUser(prisma, ADMIN_EMAIL, 'ADMIN', passwordHash);
}
