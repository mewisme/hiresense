import { describe, expect, it, jest } from '@jest/globals';
import { runWithRequestId } from '../../common/request-context';
import { AuditRepository } from './audit.repository';
import { AuditService } from './audit.service';

describe('AuditService', () => {
  it('records actor, entity metadata, and current request id', async () => {
    const create = jest.fn<AuditRepository['create']>();
    create.mockResolvedValue({} as never);
    const service = new AuditService({ create } as unknown as AuditRepository);

    await runWithRequestId('req-audit-1', () =>
      service.record({
        actorUserId: '0198f4e1-7c2a-7bcd-8123-123456789abc',
        action: 'ADMIN_USER_DISABLED',
        entityType: 'USER',
        entityId: 'user-1',
        metadata: { reason: 'support-request' },
      }),
    );

    expect(create).toHaveBeenCalledWith(
      {
        actorUserId: '0198f4e1-7c2a-7bcd-8123-123456789abc',
        action: 'ADMIN_USER_DISABLED',
        entityType: 'USER',
        entityId: 'user-1',
        metadata: { reason: 'support-request' },
        requestId: 'req-audit-1',
      },
      undefined,
    );
  });

  it('passes a transaction client through so mutation and audit can be atomic', async () => {
    const create = jest.fn<AuditRepository['create']>();
    create.mockResolvedValue({} as never);
    const service = new AuditService({ create } as unknown as AuditRepository);
    const transaction = { auditEvent: {} } as never;

    await service.record({ action: 'TEST_ACTION' }, transaction);

    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'TEST_ACTION' }),
      transaction,
    );
  });
});
