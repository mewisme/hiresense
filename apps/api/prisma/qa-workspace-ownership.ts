import { ConfigService } from '@nestjs/config';
import {
  open,
  mkdir,
  readFile,
  unlink,
  type FileHandle,
} from 'node:fs/promises';
import { basename, dirname, isAbsolute } from 'node:path';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import {
  cleanupWorkspaceOwnershipFixture,
  createWorkspaceOwnershipFixture,
  type WorkspaceOwnershipFixture,
} from '../test/e2e/workspace-ownership.fixtures';

async function main(): Promise<void> {
  const [command, manifestPath, ...extra] = process.argv.slice(2);
  if (
    (command !== 'create' && command !== 'cleanup') ||
    !manifestPath ||
    !isAbsolute(manifestPath) ||
    extra.length !== 0
  ) {
    throw new Error(
      'Usage: qa-workspace-ownership.ts create|cleanup <absoluteManifestPath>',
    );
  }
  const manifestName = basename(manifestPath);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/i.test(
      manifestName,
    )
  ) {
    throw new Error('Manifest basename must be a UUID followed by .json');
  }
  const runId = manifestName.slice(0, -5);
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error('DATABASE_URL must be explicitly injected');
  }
  const prisma = new PrismaService(
    new ConfigService({
      database: { url: databaseUrl, maxConnections: 4 },
    }),
  );

  try {
    await prisma.$connect();
    if (command === 'cleanup') {
      const fixture = JSON.parse(
        await readFile(manifestPath, 'utf8'),
      ) as WorkspaceOwnershipFixture;
      if (fixture.runId !== runId) {
        throw new Error('Manifest run ID does not match filename');
      }
      await cleanupWorkspaceOwnershipFixture(prisma, fixture);
      await unlink(manifestPath);
      console.log('Workspace ownership fixture cleaned up.');
      return;
    }

    await mkdir(dirname(manifestPath), { recursive: true, mode: 0o700 });
    const fixture = await createWorkspaceOwnershipFixture(prisma, runId);
    // No manifest is opened until the fixture transaction has committed. Exclusive
    // creation also ensures an existing recovery manifest is never overwritten.
    let manifestFile: FileHandle | undefined;
    try {
      manifestFile = await open(manifestPath, 'wx', 0o600);
      await manifestFile.writeFile(
        `${JSON.stringify(fixture, null, 2)}\n`,
        'utf8',
      );
      await manifestFile.sync();
      await manifestFile.close();
      manifestFile = undefined;
    } catch (writeError) {
      // The returned fixture is sufficient for cleanup even if no JSON was saved.
      const ownsManifestFile = manifestFile !== undefined;
      await manifestFile?.close().catch(() => undefined);
      await cleanupWorkspaceOwnershipFixture(prisma, fixture);
      if (ownsManifestFile) await unlink(manifestPath);
      throw writeError;
    }
    console.log(
      'Workspace ownership fixture created; credentials are in the private manifest.',
    );
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  // Prisma/driver errors may embed connection credentials or SQL parameters.
  // Do not print the error object, fixture, password, hash, or database URL.
  const errorName = error instanceof Error ? error.name : 'UnknownError';
  console.error(`Workspace ownership fixture command failed (${errorName}).`);
  process.exitCode = 1;
});
