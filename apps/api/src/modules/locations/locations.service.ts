import { BadRequestException, Injectable } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client';
import type { PrismaService } from '../../infrastructure/database/prisma.service';
import { LocationsRepository } from './locations.repository';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface PublicLocationNode {
  id: string;
  name: string;
  countryCode: string | null;
}

export interface PublicLocationTreeNode extends PublicLocationNode {
  children: PublicLocationNode[];
}

export interface ResolvedJobLocation {
  provinceId: bigint;
  wardId: bigint | null;
  region: string;
  ward: string | null;
  countryCode: string | null;
  displayName: string;
}

@Injectable()
export class LocationsService {
  constructor(private readonly repository: LocationsRepository) {}

  /** Whole current hierarchy (provinces, then their wards) for the location pickers. */
  async getTree(): Promise<{ items: PublicLocationTreeNode[] }> {
    const provinces = await this.repository.findCurrentTree();
    return {
      items: provinces.map((province) => ({
        id: province.publicId,
        name: province.name,
        countryCode: province.countryCode,
        children: province.children.map((ward) => ({
          id: ward.publicId,
          name: ward.name,
          countryCode: ward.countryCode,
        })),
      })),
    };
  }

  /**
   * Maps province/ward public IDs chosen in the UI to the columns stored on a job location.
   * Unknown IDs are a client error, never silently dropped.
   */
  async resolveForJobLocations(
    publicIds: string[],
    db: DbClient,
  ): Promise<Map<string, ResolvedJobLocation>> {
    const unique = [...new Set(publicIds)];
    const result = new Map<string, ResolvedJobLocation>();
    if (unique.length === 0) return result;
    const rows = await this.repository.findManyByPublicIds(unique, db);
    const byId = new Map(rows.map((row) => [row.publicId, row]));
    for (const id of unique) {
      const row = byId.get(id);
      if (!row) throw new BadRequestException(`Unknown location ${id}`);
      if (row.kind === 'WARD') {
        if (!row.parent || !row.parentId)
          throw new BadRequestException(`Location ${id} has no province`);
        result.set(id, {
          provinceId: row.parentId,
          wardId: row.id,
          region: row.parent.name,
          ward: row.name,
          countryCode: row.countryCode ?? row.parent.countryCode,
          displayName: `${row.name}, ${row.parent.name}`,
        });
      } else {
        result.set(id, {
          provinceId: row.id,
          wardId: null,
          region: row.name,
          ward: null,
          countryCode: row.countryCode,
          displayName: row.name,
        });
      }
    }
    return result;
  }
}
