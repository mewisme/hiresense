import { Injectable } from '@nestjs/common';
import type { Prisma } from '../../../generated/prisma/client';
import { PrismaService } from '../../../infrastructure/database/prisma.service';
import { buildCompanyReadWhere } from '../../companies/company-access.policy';
import type { CompanyActor } from '../../companies/company-access.service';
import { APPLICATION_VIEW_MEMBERSHIP_ROLES } from '../policies/application-access.policy';
import type { ApplicationFilterOptionsQueryDto } from '../dto/application-filter-options-query.dto';

export type ApplicationOptionsAudience = 'candidate' | 'recruiter' | 'admin';

@Injectable()
export class ApplicationFilterOptionsRepository {
  constructor(private readonly prisma: PrismaService) {}

  companyScope(
    actor: CompanyActor,
    audience: ApplicationOptionsAudience,
  ): Prisma.CompanyWhereInput {
    return audience === 'candidate'
      ? {
          jobs: {
            some: {
              applications: {
                some: { candidateProfile: { userId: actor.id } },
              },
            },
          },
        }
      : buildCompanyReadWhere(actor, APPLICATION_VIEW_MEMBERSHIP_ROLES);
  }

  jobScope(
    actor: CompanyActor,
    audience: ApplicationOptionsAudience,
  ): Prisma.JobWhereInput {
    return audience === 'candidate'
      ? { applications: { some: { candidateProfile: { userId: actor.id } } } }
      : { company: this.companyScope(actor, audience) };
  }

  countCompanies(
    actor: CompanyActor,
    audience: ApplicationOptionsAudience,
    ids: string[],
  ) {
    return this.prisma.company.count({
      where: {
        AND: [this.companyScope(actor, audience), { publicId: { in: ids } }],
      },
    });
  }

  countJobs(
    actor: CompanyActor,
    audience: ApplicationOptionsAudience,
    ids: string[],
    companyIds?: string[],
  ) {
    return this.prisma.job.count({
      where: {
        AND: [
          this.jobScope(actor, audience),
          { publicId: { in: ids } },
          ...(companyIds?.length
            ? [{ company: { publicId: { in: companyIds } } }]
            : []),
        ],
      },
    });
  }

  async list(
    actor: CompanyActor,
    audience: ApplicationOptionsAudience,
    query: ApplicationFilterOptionsQueryDto,
  ) {
    const skip = (query.page - 1) * query.limit;
    if (query.kind === 'COMPANY') {
      const where: Prisma.CompanyWhereInput = {
        AND: [
          this.companyScope(actor, audience),
          ...(query.ids?.length ? [{ publicId: { in: query.ids } }] : []),
          ...(!query.ids?.length && query.q
            ? [{ name: { contains: query.q, mode: 'insensitive' as const } }]
            : []),
        ],
      };
      const [rows, total] = await Promise.all([
        this.prisma.company.findMany({
          where,
          select: { publicId: true, name: true },
          orderBy: [{ name: 'asc' }, { publicId: 'asc' }],
          skip,
          take: query.limit,
        }),
        this.prisma.company.count({ where }),
      ]);
      return {
        items: rows.map((row) => ({ id: row.publicId, label: row.name })),
        total,
      };
    }
    const where: Prisma.JobWhereInput = {
      AND: [
        this.jobScope(actor, audience),
        ...(query.companyIds?.length
          ? [{ company: { publicId: { in: query.companyIds } } }]
          : []),
        ...(query.ids?.length ? [{ publicId: { in: query.ids } }] : []),
        ...(!query.ids?.length && query.q
          ? [
              {
                versions: {
                  some: {
                    title: { contains: query.q, mode: 'insensitive' as const },
                  },
                },
              },
            ]
          : []),
      ],
    };
    const [rows, total] = await Promise.all([
      this.prisma.job.findMany({
        where,
        select: {
          publicId: true,
          slug: true,
          company: { select: { publicId: true } },
          job_versions_jobs_current_published_version_id_idTojob_versions: {
            select: { title: true },
          },
          versions: {
            select: { title: true },
            orderBy: [{ versionNo: 'desc' }],
            take: 1,
          },
        },
        orderBy: [{ publicId: 'asc' }],
        skip,
        take: query.limit,
      }),
      this.prisma.job.count({ where }),
    ]);
    return {
      items: rows.map((row) => ({
        id: row.publicId,
        label:
          row.job_versions_jobs_current_published_version_id_idTojob_versions
            ?.title ??
          row.versions[0]?.title ??
          row.slug,
        companyId: row.company.publicId,
      })),
      total,
    };
  }
}
