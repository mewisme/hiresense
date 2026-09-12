import { Injectable } from '@nestjs/common';

import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';

type DbClient = PrismaService | Prisma.TransactionClient;

export interface CreateCompanyInput {
  name: string;
  slug: string;

  description?: string | null;
  websiteUrl?: string | null;
  headquartersAddress?: string | null;

  companySizeMin?: number | null;
  companySizeMax?: number | null;

  createdByUserId: string;
}

export interface UpdateCompanyInput {
  name?: string;
  description?: string | null;
  websiteUrl?: string | null;
  headquartersAddress?: string | null;
  companySizeMin?: number | null;
  companySizeMax?: number | null;
}

@Injectable()
export class CompaniesRepository {
  constructor(private readonly prisma: PrismaService) {}

  findById(id: string, db: DbClient = this.prisma) {
    return db.company.findUnique({
      where: {
        id,
      },
    });
  }

  findBySlug(slug: string, db: DbClient = this.prisma) {
    return db.company.findUnique({
      where: {
        slug,
      },
    });
  }

  findByIdWithIndustries(id: string, db: DbClient = this.prisma) {
    return db.company.findUnique({
      where: { id },
      include: {
        industries: {
          include: { industry: true },
          orderBy: { ordinal: 'asc' },
        },
      },
    });
  }

  create(input: CreateCompanyInput, db: DbClient = this.prisma) {
    return db.company.create({
      data: {
        name: input.name,

        slug: input.slug,

        description: input.description,

        websiteUrl: input.websiteUrl,

        headquartersAddress: input.headquartersAddress,

        companySizeMin: input.companySizeMin,

        companySizeMax: input.companySizeMax,

        createdByUserId: input.createdByUserId,

        status: 'ACTIVE',
      },
    });
  }

  update(id: string, input: UpdateCompanyInput, db: DbClient = this.prisma) {
    return db.company.update({
      where: { id },
      data: { ...input, updatedAt: new Date() },
    });
  }
}
