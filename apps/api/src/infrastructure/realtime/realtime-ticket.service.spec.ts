import { RealtimeTicketService } from './realtime-ticket.service';
import type { RealtimeCommandStore } from './realtime.types';

function memoryStore(): RealtimeCommandStore & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    keyFor: (...parts) => ['p', ...parts].join(':'),
    set: async (key, value) => void data.set(key, value),
    get: async (key) => data.get(key) ?? null,
    getdel: async (key) => {
      const value = data.get(key) ?? null;
      data.delete(key);
      return value;
    },
  };
}

const payload = (validUntil: Date, origin = 'https://app.example') => ({
  kind: 'user' as const,
  userPublicId: 'u'.repeat(12),
  sessionPublicId: 's'.repeat(12),
  validUntil: validUntil.toISOString(),
  origin,
});

describe('RealtimeTicketService', () => {
  it('consumes a ticket exactly once and never stores it in clear text', async () => {
    const store = memoryStore();
    const service = new RealtimeTicketService(store);
    const { ticket } = await service.issue(
      payload(new Date(Date.now() + 60_000)),
    );
    expect([...store.data.keys()].some((key) => key.includes(ticket))).toBe(
      false,
    );
    await expect(
      service.consume(ticket, 'https://app.example'),
    ).resolves.toMatchObject({ kind: 'user' });
    await expect(
      service.consume(ticket, 'https://app.example'),
    ).resolves.toBeNull();
  });

  it('rejects a ticket presented from a different origin and burns it', async () => {
    const service = new RealtimeTicketService(memoryStore());
    const { ticket } = await service.issue(
      payload(new Date(Date.now() + 60_000)),
    );
    await expect(
      service.consume(ticket, 'https://evil.example'),
    ).resolves.toBeNull();
    await expect(
      service.consume(ticket, 'https://app.example'),
    ).resolves.toBeNull();
  });

  it('rejects a ticket whose session/capability validity already ended', async () => {
    const service = new RealtimeTicketService(memoryStore());
    const { ticket } = await service.issue(payload(new Date(Date.now() - 1)));
    await expect(
      service.consume(ticket, 'https://app.example'),
    ).resolves.toBeNull();
  });
});
