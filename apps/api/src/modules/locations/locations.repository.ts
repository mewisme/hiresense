import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

const resolveSelect = {
  publicId: true,
  id: true,
  kind: true,
  name: true,
  countryCode: true,
  parentId: true,
  parent: { select: { id: true, name: true, countryCode: true } },
} satisfies Prisma.LocationSelect;

@Injectable()
export class LocationsRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Current provinces with their current wards; deprecated entries are excluded. */
  findCurrentTree() {
    return this.prisma.location.findMany({
      where: { kind: 'PROVINCE', isDeprecated: false },
      select: {
        publicId: true,
        name: true,
        countryCode: true,
        children: {
          where: { kind: 'WARD', isDeprecated: false },
          select: { publicId: true, name: true, countryCode: true },
          orderBy: [{ name: 'asc' }, { id: 'asc' }],
        },
      },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
    });
  }

  findManyByPublicIds(publicIds: string[], db: DbClient = this.prisma) {
    return db.location.findMany({
      where: {
        publicId: { in: publicIds },
        kind: { in: ['PROVINCE', 'WARD'] },
      },
      select: resolveSelect,
    });
  }
}
