import { describe, expect, it, jest } from '@jest/globals';
import type { Prisma } from '../../../generated/prisma/client';
import { ResumesRepository } from './resumes.repository';

interface Scenario {
  run?: { status: string } | null;
  locked?: boolean;
  resume?: { currentVersionId: bigint | null; nameIsCustom: boolean } | null;
  newer?: boolean;
}

function setup(scenario: Scenario = {}) {
  const run =
    scenario.run === null
      ? null
      : {
          id: 5n,
          status: 'SUCCEEDED',
          createdAt: new Date('2026-11-18T00:00:00Z'),
          resumeVersionId: 7n,
          resumeVersion: { resumeId: 3n },
          ...scenario.run,
        };
  const update = jest.fn(async () => ({}));
  const tx = {
    resumeParseRun: {
      findUnique: jest.fn(async () => run),
      findFirst: jest.fn(async () => (scenario.newer ? { id: 6n } : null)),
    },
    $queryRaw: jest.fn(async () =>
      scenario.locked === false ? [] : [{ id: 3n }],
    ),
    resume: {
      findUnique: jest.fn(async () =>
        scenario.resume === null
          ? null
          : { currentVersionId: 7n, nameIsCustom: false, ...scenario.resume },
      ),
      update,
    },
  };
  const repository = new ResumesRepository({} as never);
  const apply = (name: string | null) =>
    repository.applySuggestedNameForParseRun(
      5n,
      name,
      tx as unknown as Prisma.TransactionClient,
    );
  return { apply, update, tx };
}

describe('ResumesRepository.applySuggestedNameForParseRun', () => {
  it('stores the suggestion and the effective name while the name is automatic', async () => {
    const { apply, update } = setup();
    await apply('Backend Developer');
    expect(update).toHaveBeenCalledWith({
      where: { id: 3n },
      data: { suggestedName: 'Backend Developer', name: 'Backend Developer' },
    });
  });

  it('keeps a custom effective name but still stores the suggestion', async () => {
    const { apply, update } = setup({
      resume: { currentVersionId: 7n, nameIsCustom: true },
    });
    await apply('Backend Developer');
    expect(update).toHaveBeenCalledWith({
      where: { id: 3n },
      data: { suggestedName: 'Backend Developer' },
    });
  });

  it('keeps the best earlier suggestion when the new one is null', async () => {
    const { apply, update, tx } = setup();
    await apply(null);
    expect(update).not.toHaveBeenCalled();
    expect(tx.resumeParseRun.findUnique).not.toHaveBeenCalled();
  });

  it.each<[string, Scenario]>([
    ['the run is not SUCCEEDED', { run: { status: 'PROCESSING' } }],
    ['the run does not exist', { run: null }],
    ['the resume is deleted', { locked: false }],
    [
      'the version is no longer current',
      { resume: { currentVersionId: 8n, nameIsCustom: false } },
    ],
    ['a newer succeeded run exists', { newer: true }],
  ])('writes nothing when %s', async (_label, scenario) => {
    const { apply, update } = setup(scenario);
    await apply('Backend Developer');
    expect(update).not.toHaveBeenCalled();
  });
});
