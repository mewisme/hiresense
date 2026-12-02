import assert from 'node:assert/strict';
import test from 'node:test';

import { importJobBatch, type ImportReport } from '../src/market/import-batch.js';
import { decideJobAction, isFrozenJob } from '../src/market/import-plan.js';
import type { NormalizedJobV2 } from '../src/market/schema.js';

function report(): ImportReport {
  return {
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
    dryRun: false,
  };
}

function job(overrides: Partial<NormalizedJobV2> = {}): NormalizedJobV2 {
  return {
    schemaVersion: 2,
    source: 'topcv',
    externalJobId: '77',
    externalCompanyId: 'c1',
    sourceUrl: 'https://example.invalid/77',
    crawledAt: '2026-11-01T00:00:00.000Z',
    sourceHash: 'new-hash',
    slugBase: 'job-77',
    title: 'Title',
    description: 'Description',
    requirements: [],
    benefits: [],
    employmentType: null,
    workplaceType: null,
    experienceMinMonths: null,
    experienceMaxMonths: null,
    educationMinDegree: null,
    seniorityLevel: null,
    seniorityLabel: null,
    openings: null,
    genderRequirement: null,
    ageMin: null,
    ageMax: null,
    requirementTags: [],
    managementExperienceMonths: null,
    salaryMin: null,
    salaryMax: null,
    salaryCurrency: null,
    salaryNegotiable: false,
    salaryPeriod: null,
    salaryBasis: null,
    workingTime: [],
    howToApply: [],
    postedAt: null,
    deadline: null,
    locations: [],
    categoryPaths: [],
    industries: [],
    skills: [],
    benefitTags: [],
    ...overrides,
  } as NormalizedJobV2;
}

function fakeTx(existing: { status: string; deletedAt?: Date | null }) {
  const calls = { raw: [] as string[], versionCreates: 0, jobUpdates: [] as unknown[] };
  const tx = {
    jobSource: {
      findMany: async () => [
        {
          jobId: 5n,
          externalId: '77',
          sourceHash: 'old-hash',
          job: {
            currentPublishedVersionId: 9n,
            firstPublishedAt: new Date('2026-01-01T00:00:00Z'),
            status: existing.status,
            deletedAt: existing.deletedAt ?? null,
          },
        },
      ],
    },
    jobVersion: {
      groupBy: async () => [{ jobId: 5n, _max: { versionNo: 3 } }],
      createManyAndReturn: async ({
        data,
      }: {
        data: Array<{ jobId: bigint; publishedAt: Date }>;
      }) => {
        calls.versionCreates += data.length;
        return data.map((row, index) => ({
          id: BigInt(100 + index),
          jobId: row.jobId,
          publishedAt: row.publishedAt,
        }));
      },
      updateMany: async () => ({ count: 1 }),
    },
    job: {
      updateMany: async (args: unknown) => {
        calls.jobUpdates.push(args);
        return { count: 1 };
      },
    },
    $executeRaw: async (query: { sql: string }) => {
      calls.raw.push(query.sql);
      return 1;
    },
  };
  return { tx: tx as unknown as Parameters<typeof importJobBatch>[0], calls };
}

const context = (closeExpired = false) => ({
  adminId: 1n,
  companyIdByExternal: new Map([['c1', 10n]]),
  categoryIdByExternal: new Map<number, bigint>(),
  closeExpired,
  now: new Date('2026-11-27T00:00:00Z'),
});

test('moderated, closed and deleted jobs are frozen', () => {
  for (const status of ['CLOSED', 'PAUSED', 'SUSPENDED', 'ARCHIVED']) {
    assert.equal(isFrozenJob({ status, deletedAt: null }), true, status);
  }
  assert.equal(isFrozenJob({ status: 'PUBLISHED', deletedAt: new Date() }), true);
  assert.equal(isFrozenJob({ status: 'PUBLISHED', deletedAt: null }), false);
  assert.equal(isFrozenJob({ status: 'DRAFT', deletedAt: null }), false);
  assert.equal(
    decideJobAction({ sourceHash: 'a', hasPublishedVersion: true, frozen: true }, 'b'),
    'frozen',
  );
});

test('a changed source hash never revives a frozen job', async () => {
  for (const existing of [
    { status: 'CLOSED' },
    { status: 'PAUSED' },
    { status: 'SUSPENDED' },
    { status: 'ARCHIVED' },
    { status: 'PUBLISHED', deletedAt: new Date('2026-06-01T00:00:00Z') },
  ]) {
    const { tx, calls } = fakeTx(existing);
    const result = report();
    await importJobBatch(tx, context(true), [job()], result);
    assert.equal(calls.versionCreates, 0, JSON.stringify(existing));
    assert.deepEqual(calls.raw, [], JSON.stringify(existing));
    assert.deepEqual(calls.jobUpdates, [], JSON.stringify(existing));
    assert.equal(result.newVersions, 0);
    assert.equal(result.closed, 0);
  }
});

test('an active job still gets a new published version and pin without clearing deleted_at', async () => {
  for (const status of ['PUBLISHED', 'DRAFT']) {
    const { tx, calls } = fakeTx({ status });
    const result = report();
    await importJobBatch(tx, context(), [job()], result);
    assert.equal(calls.versionCreates, 1, status);
    assert.equal(result.newVersions, 1, status);
    const pin = calls.raw.find((sql) => sql.includes('current_published_version_id'));
    assert.ok(pin, status);
    assert.doesNotMatch(pin, /deleted_at\s*=\s*NULL/i);
    assert.match(pin, /deleted_at IS NULL/);
    assert.match(pin, /NOT IN/);
  }
});
