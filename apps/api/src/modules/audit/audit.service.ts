import { Injectable } from '@nestjs/common';
import { getRequestId } from '../../common/request-context';
import type { Prisma } from '../../generated/prisma/client';
import { AuditRepository, type AuditDbClient } from './audit.repository';

export interface RecordAuditEventInput {
  actorUserId?: bigint | null;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  metadata?: Prisma.InputJsonObject;
}

@Injectable()
export class AuditService {
  constructor(private readonly auditRepository: AuditRepository) {}

  record(input: RecordAuditEventInput, db?: AuditDbClient) {
    return this.auditRepository.create(
      {
        ...input,
        requestId: getRequestId() ?? null,
      },
      db,
    );
  }

  async list(page: number, limit: number) {
    const [items, total] = await Promise.all([
      this.auditRepository.list({ skip: (page - 1) * limit, take: limit }),
      this.auditRepository.count(),
    ]);
    return {
      items: items.map((item) => ({
        ...item,
        id: item.id.toString(),
        actor: item.actor
          ? { id: item.actor.publicId, email: item.actor.email }
          : null,
      })),
      total,
    };
  }
}
