import { RealtimePublisherService } from './realtime-publisher.service';

const publication = {
  resource: 'notifications' as const,
  audience: { kind: 'user' as const, userId: 'user-1' },
};

describe('RealtimePublisherService', () => {
  it('does nothing when disabled', async () => {
    const bus = { publish: jest.fn() };
    await new RealtimePublisherService(
      bus as never,
      { get: () => false } as never,
    ).publish(publication);
    expect(bus.publish).not.toHaveBeenCalled();
  });

  it('wraps the publication in a unique envelope and swallows bus failures', async () => {
    const bus = { publish: jest.fn(async () => undefined) };
    const service = new RealtimePublisherService(
      bus as never,
      { get: () => true } as never,
    );
    await service.publish(publication);
    await service.publish(publication);
    const [first, second] = bus.publish.mock.calls.map(
      ([m]) => m as { id: string; occurredAt: string },
    );
    expect(first!.id).not.toBe(second!.id);
    expect(Number.isNaN(Date.parse(first!.occurredAt))).toBe(false);
    bus.publish.mockRejectedValueOnce(new Error('valkey down'));
    await expect(service.publish(publication)).resolves.toBeUndefined();
  });
});
