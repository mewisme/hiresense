import { ConfigService } from '@nestjs/config';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { createInterface } from 'node:readline';
import { resolveDatabaseUrl } from '../src/config/database.config';
import { storageConfig } from '../src/config/storage.config';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { R2StorageProvider } from '../src/infrastructure/storage/providers/r2/r2-storage.provider';
import { SeedStorageProvider } from '../src/infrastructure/storage/providers/seed/seed-storage.provider';
import { StorageService } from '../src/infrastructure/storage/storage.service';
import { FileStorageService } from '../src/modules/files/file-storage.service';
import { FileObjectsRepository } from '../src/modules/files/repositories/file-objects.repository';

const SOURCE = 'topcv';
const BUCKET = 'company-assets';

interface NormalizedAsset {
  path: string;
  mimeType: string;
  sizeBytes: number;
  sha256: string;
  extension: string;
}

interface CompanyLine {
  externalCompanyId: string;
  logo: NormalizedAsset | null;
  cover: NormalizedAsset | null;
}

function parseArgs(argv: string[]): { companies: string; adminId: bigint } {
  let companies: string | undefined;
  let adminId: string | undefined;
  for (let i = 0; i < argv.length; i += 2) {
    if (argv[i] === '--companies') companies = argv[i + 1];
    else if (argv[i] === '--admin-id') adminId = argv[i + 1];
    else throw new Error(`Unknown argument ${argv[i]}`);
  }
  if (!companies || !isAbsolute(companies)) {
    throw new Error('--companies must be an absolute path');
  }
  if (!adminId || !/^\d+$/.test(adminId)) {
    throw new Error('--admin-id must be a bigint string');
  }
  return { companies, adminId: BigInt(adminId) };
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const config = new ConfigService({
    ...storageConfig(),
    database: { url: resolveDatabaseUrl(), maxConnections: 4 },
  });
  const prisma = new PrismaService(config);
  const storage = new StorageService(
    config,
    new SeedStorageProvider(config),
    new R2StorageProvider(config),
  );
  const files = new FileStorageService(
    storage,
    new FileObjectsRepository(prisma),
  );

  let stored = 0;
  let skipped = 0;
  let failed = 0;

  try {
    await prisma.$connect();
    const lines = createInterface({
      input: createReadStream(args.companies, { encoding: 'utf8' }),
      crlfDelay: Infinity,
    });

    for await (const line of lines) {
      if (!line.trim()) continue;
      const company = JSON.parse(line) as CompanyLine;
      if (!company.logo && !company.cover) continue;

      const row = await prisma.company.findFirst({
        where: {
          source: { source: SOURCE, externalId: company.externalCompanyId },
        },
        select: {
          id: true,
          publicId: true,
          logoFile: { select: { sha256: true } },
          coverFile: { select: { sha256: true } },
        },
      });
      if (!row) {
        console.error(
          `FAIL company ${company.externalCompanyId}: not imported`,
        );
        failed++;
        continue;
      }

      for (const kind of ['logo', 'cover'] as const) {
        const asset = company[kind];
        if (!asset) continue;
        const current = kind === 'logo' ? row.logoFile : row.coverFile;
        if (current?.sha256 === asset.sha256) {
          skipped++;
          continue;
        }
        try {
          const data = await readFile(asset.path);
          const sha256 = createHash('sha256').update(data).digest('hex');
          if (sha256 !== asset.sha256 || data.length !== asset.sizeBytes) {
            throw new Error('asset file does not match normalized record');
          }
          const objectKey = `${row.publicId}/${kind}-${asset.sha256.slice(0, 16)}.${asset.extension}`;
          const existing = await prisma.fileObject.findUnique({
            where: {
              storageProvider_bucket_objectKey: {
                storageProvider: storage.defaultProviderCode,
                bucket: BUCKET,
                objectKey,
              },
            },
          });
          let fileObjectId: bigint;
          if (existing && existing.status === 'ACTIVE') {
            fileObjectId = existing.id;
          } else {
            if (existing) {
              await prisma.fileObject.delete({ where: { id: existing.id } });
            }
            const result = await files.store({
              bucket: BUCKET,
              objectKey,
              originalFilename: `${kind}.${asset.extension}`,
              mimeType: asset.mimeType,
              sizeBytes: BigInt(data.length),
              uploadedByUserId: args.adminId,
              content: createReadStream(asset.path),
            });
            fileObjectId = result.fileObject.id;
          }
          await prisma.company.update({
            where: { id: row.id },
            data:
              kind === 'logo'
                ? { logoFileObjectId: fileObjectId }
                : { coverFileObjectId: fileObjectId },
          });
          stored++;
        } catch (error) {
          failed++;
          console.error(
            `FAIL ${company.externalCompanyId} ${kind}: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
    }
  } finally {
    await prisma.$disconnect();
  }

  console.log(`stored=${stored} skipped=${skipped} failed=${failed}`);
  if (failed > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
