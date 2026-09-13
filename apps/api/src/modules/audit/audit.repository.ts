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

  count(db: AuditDbClient = this.prisma) {
    return db.auditEvent.count();
  }
}
