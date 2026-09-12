import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { normalizeIndustryName } from '../utils/industry-name.util';

type DbClient = PrismaService | Prisma.TransactionClient;

@Injectable()
export class IndustriesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findAllActive(db: DbClient = this.prisma) {
    return db.industry.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
  }

  async upsertByNames(names: string[], db: DbClient = this.prisma) {
    const unique = new Map<string, string>();
    for (const rawName of names) {
      const normalizedName = normalizeIndustryName(rawName);
      if (!normalizedName || unique.has(normalizedName)) continue;
      unique.set(
        normalizedName,
        rawName.normalize('NFKC').trim().replace(/\s+/g, ' '),
      );
    }
    return Promise.all(
      [...unique.entries()].map(([normalizedName, name]) =>
        db.industry.upsert({
          where: { normalizedName },
          update: { name, isActive: true, updatedAt: new Date() },
          create: { name, normalizedName },
        }),
      ),
    );
  }
}
