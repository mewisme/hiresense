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

  async list(
    page: number,
    limit: number,
    filters?: {
      action?: string;
      actorId?: string;
      entityType?: string;
      from?: Date;
      to?: Date;
    },
  ) {
    const [items, total] = await Promise.all([
      this.auditRepository.list({
        skip: (page - 1) * limit,
        take: limit,
        ...filters,
      }),
      this.auditRepository.count(filters),
    ]);
    const sanitized = items.map((item) => {
      const { id: _id, ...rest } = item;
      return {
        ...rest,
        actor: item.actor
          ? { id: item.actor.publicId, email: item.actor.email }
          : null,
      };
    });
    return { items: sanitized, total };
  }
}
