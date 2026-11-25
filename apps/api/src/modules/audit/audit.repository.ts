import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';

export type AuditDbClient = PrismaService | Prisma.TransactionClient;

export interface CreateAuditEventInput {
  actorUserId?: bigint | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  requestId?: string | null;
  metadata?: Prisma.InputJsonObject;
}

export interface ListAuditEventsInput {
  skip: number;
  take: number;
  action?: string;
  actorId?: string;
  entityType?: string;
  from?: Date;
  to?: Date;
}

function auditWhere(
  filters: Pick<
    ListAuditEventsInput,
    'action' | 'actorId' | 'entityType' | 'from' | 'to'
  >,
): Prisma.AuditEventWhereInput {
  return {
    ...(filters.action ? { action: filters.action } : {}),
    ...(filters.actorId ? { actor: { publicId: filters.actorId } } : {}),
    ...(filters.entityType ? { entityType: filters.entityType } : {}),
    ...(filters.from || filters.to
      ? {
          createdAt: {
            ...(filters.from ? { gte: filters.from } : {}),
            ...(filters.to ? { lte: filters.to } : {}),
          },
        }
      : {}),
  };
}

@Injectable()
export class AuditRepository {
  constructor(private readonly prisma: PrismaService) {}

  create(input: CreateAuditEventInput, db: AuditDbClient = this.prisma) {
    return db.auditEvent.create({
      data: {
        actorUserId: input.actorUserId ?? null,
        action: input.action,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        requestId: input.requestId ?? null,
        metadata: input.metadata ?? {},
      },
    });
  }

  list(input: ListAuditEventsInput, db: AuditDbClient = this.prisma) {
    return db.auditEvent.findMany({
      where: auditWhere(input),
      select: {
        id: true,
        action: true,
        entityType: true,
        entityId: true,
        requestId: true,
        metadata: true,
        createdAt: true,
        actor: { select: { publicId: true, email: true } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      skip: input.skip,
      take: input.take,
    });
  }

  count(
    filters?: Pick<
      ListAuditEventsInput,
      'action' | 'actorId' | 'entityType' | 'from' | 'to'
    >,
    db: AuditDbClient = this.prisma,
  ) {
    return db.auditEvent.count({ where: auditWhere(filters ?? {}) });
  }
}
