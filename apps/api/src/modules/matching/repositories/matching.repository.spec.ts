import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import type { PrismaService } from '../../../infrastructure/database/prisma.service';
import { MatchingRepository } from './matching.repository';

interface FakeRun {
  id: bigint;
  status: string;
  createdAt: Date;
  hasProfile: boolean;
}

const day = (n: number) => new Date(Date.UTC(2026, 10, n));
const run = (
  id: bigint,
  status: string,
  createdDay: number,
  hasProfile: boolean,
): FakeRun => ({ id, status, createdAt: day(createdDay), hasProfile });

/** In-memory emulation of the few Prisma calls the pin helpers use. */
function createRepository(runs: FakeRun[], pin: bigint | null) {
  const application = { resumeParseRunId: pin };
  const pinned = () => runs.find((r) => r.id === application.resumeParseRunId);
  const findFirst = jest.fn(
    async (args: { where: { status: string; profiles?: unknown } }) =>
      runs
        .filter(
          (r) =>
            r.status === args.where.status &&
            (!args.where.profiles || r.hasProfile),
        )
        .sort(
          (a, b) =>
            b.createdAt.getTime() - a.createdAt.getTime() ||
            Number(b.id - a.id),
        )[0] ?? null,
  );
  const update = jest.fn(
    async (args: { data: { resumeParseRunId: bigint } }) => {
      application.resumeParseRunId = args.data.resumeParseRunId;
      return {};
    },
  );
  const queryRaw = jest.fn(async () => []);
  const tx = {
    $queryRaw: queryRaw,
    application: {
      findUnique: jest.fn(async () => {
        const current = pinned();
        return {
          resumeVersionId: 5n,
          resumeParseRunId: application.resumeParseRunId,
          resumeParseRun: current
            ? {
                id: current.id,
                status: current.status,
                createdAt: current.createdAt,
                profiles: current.hasProfile ? [{ id: 1n }] : [],
              }
            : null,
        };
      }),
      update,
    },
    resumeParseRun: { findFirst },
  };
  const prisma = {
    $transaction: async (fn: (client: typeof tx) => Promise<unknown>) => fn(tx),
  } as unknown as PrismaService;
  return {
    repository: new MatchingRepository(prisma),
    application,
    update,
    queryRaw,
  };
}

describe('MatchingRepository.resolveSnapshotParseRunId', () => {
  it('never overwrites a pin that succeeded with a stored profile, even after a newer reparse', async () => {
    const f = createRepository(
      [run(1n, 'SUCCEEDED', 1, true), run(2n, 'SUCCEEDED', 5, true)],
      1n,
    );
    await expect(f.repository.resolveSnapshotParseRunId(10n)).resolves.toBe(1n);
    expect(f.update).not.toHaveBeenCalled();
    expect(f.application.resumeParseRunId).toBe(1n);
    expect(f.queryRaw).toHaveBeenCalledTimes(1);
  });

  it('pins the latest profiled succeeded run when there is no pin', async () => {
    const f = createRepository(
      [
        run(1n, 'SUCCEEDED', 1, true),
        run(2n, 'SUCCEEDED', 3, false),
        run(3n, 'FAILED', 5, false),
      ],
      null,
    );
    await expect(f.repository.resolveSnapshotParseRunId(10n)).resolves.toBe(1n);
    expect(f.application.resumeParseRunId).toBe(1n);
  });

  it('falls back to the latest succeeded run when none has a profile', async () => {
    const f = createRepository(
      [run(1n, 'SUCCEEDED', 1, false), run(2n, 'SUCCEEDED', 3, false)],
      null,
    );
    await expect(f.repository.resolveSnapshotParseRunId(10n)).resolves.toBe(2n);
  });

  it('moves a failed pin onto a usable run', async () => {
    const f = createRepository(
      [run(1n, 'FAILED', 1, false), run(2n, 'SUCCEEDED', 3, true)],
      1n,
    );
    await expect(f.repository.resolveSnapshotParseRunId(10n)).resolves.toBe(2n);
    expect(f.application.resumeParseRunId).toBe(2n);
    // The pair assessment pointer is dropped in the same UPDATE as the pin.
    expect(f.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { resumeParseRunId: 2n, currentAssessmentRunId: null },
      }),
    );
  });

  it('moves a profileless pin onto a newer run that has a profile', async () => {
    const f = createRepository(
      [run(1n, 'SUCCEEDED', 1, false), run(2n, 'SUCCEEDED', 3, true)],
      1n,
    );
    await expect(f.repository.resolveSnapshotParseRunId(10n)).resolves.toBe(2n);
  });

  it('does not rewrite the pin when it already is the best candidate', async () => {
    const f = createRepository([run(1n, 'SUCCEEDED', 1, false)], 1n);
    await expect(f.repository.resolveSnapshotParseRunId(10n)).resolves.toBe(1n);
    expect(f.update).not.toHaveBeenCalled();
  });

  it('returns null and keeps the pin untouched without any succeeded run', async () => {
    const f = createRepository([run(1n, 'FAILED', 1, false)], 1n);
    await expect(
      f.repository.resolveSnapshotParseRunId(10n),
    ).resolves.toBeNull();
    expect(f.update).not.toHaveBeenCalled();
  });
});

describe('MatchingRepository.adoptLatestProfiledParseRun', () => {
  it('moves a good pin to a newer profiled run only through the explicit action', async () => {
    const f = createRepository(
      [run(1n, 'SUCCEEDED', 1, true), run(2n, 'SUCCEEDED', 5, true)],
      1n,
    );
    await expect(f.repository.adoptLatestProfiledParseRun(10n)).resolves.toBe(
      2n,
    );
    expect(f.application.resumeParseRunId).toBe(2n);
    expect(f.queryRaw).toHaveBeenCalledTimes(1);
    expect(f.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: { resumeParseRunId: 2n, currentAssessmentRunId: null },
      }),
    );
  });

  it('is a no-op once the pin is the latest profiled run', async () => {
    const f = createRepository(
      [run(1n, 'SUCCEEDED', 1, true), run(2n, 'SUCCEEDED', 5, true)],
      2n,
    );
    await expect(
      f.repository.adoptLatestProfiledParseRun(10n),
    ).resolves.toBeNull();
    expect(f.update).not.toHaveBeenCalled();
  });

  it('ignores newer runs that have no profile or did not succeed', async () => {
    const f = createRepository(
      [
        run(1n, 'SUCCEEDED', 1, true),
        run(2n, 'SUCCEEDED', 5, false),
        run(3n, 'FAILED', 6, false),
      ],
      1n,
    );
    await expect(
      f.repository.adoptLatestProfiledParseRun(10n),
    ).resolves.toBeNull();
    expect(f.update).not.toHaveBeenCalled();
  });
});

describe('MatchingRepository current-pointer scans', () => {
  function createScanRepository(rows: unknown[] = []) {
    const queryRaw = jest.fn(async (_query: Prisma.Sql) => rows);
    const repository = new MatchingRepository({
      $queryRaw: queryRaw,
    } as unknown as PrismaService);
    return { repository, queryRaw };
  }

  it('judges the current run by snapshot and keeps only the tuple guard in the missing-run scan', async () => {
    const { repository, queryRaw } = createScanRepository();
    await repository.findApplicationsMissingHybridRun(200);
    const { sql } = queryRaw.mock.calls[0]![0];
    expect(sql).toContain('current_run.job_version_id <> a.job_version_id');
    expect(sql).toContain('current_run.resume_parse_run_id <> parse.id');
    expect(sql).toContain('tuple_run.resume_parse_run_id = parse.id');
    // The broad "any SUCCEEDED run of the active pipeline" guard is gone.
    expect(sql).not.toContain('AS done');
  });

  it('selects only open, pinned applications with a SUCCEEDED run of the exact snapshot', async () => {
    const { repository, queryRaw } = createScanRepository([
      { id: 4n },
      { id: 6n },
    ]);
    await expect(
      repository.findApplicationsNeedingCurrentRepair(200),
    ).resolves.toEqual([4n, 6n]);
    const { sql, values } = queryRaw.mock.calls[0]![0];
    expect(sql).toContain('a.withdrawn_at IS NULL');
    expect(sql).toContain('stage.is_terminal = false');
    expect(sql).toContain('a.resume_parse_run_id IS NOT NULL');
    expect(sql).toContain("candidate.status = 'SUCCEEDED'");
    expect(sql).toContain('candidate.job_version_id = a.job_version_id');
    expect(sql).toContain(
      'candidate.resume_parse_run_id = a.resume_parse_run_id',
    );
    expect(sql).toContain('candidate_pipeline.is_active');
    expect(sql).toContain('LIMIT');
    expect(values).toContain(200);
  });
});
