import { VerificationWaitService } from './verification-wait.service';

function memoryStore() {
  const data = new Map<string, string>();
  return {
    data,
    keyFor: (...parts: string[]) => parts.join(':'),
    set: jest.fn(
      async (key: string, value: string) => void data.set(key, value),
    ),
    get: jest.fn(async (key: string) => data.get(key) ?? null),
    getdel: jest.fn(),
  };
}

const config = (enabled: boolean) => ({ get: () => enabled }) as never;

describe('VerificationWaitService', () => {
  it('issues nothing when realtime is disabled', async () => {
    const store = memoryStore();
    const service = new VerificationWaitService(store as never, config(false));
    await expect(service.issue('user-pub-001')).resolves.toBeUndefined();
    expect(store.set).not.toHaveBeenCalled();
  });

  it('stores only a hash and resolves the capability back to the user', async () => {
    const store = memoryStore();
    const service = new VerificationWaitService(store as never, config(true));
    const grant = await service.issue('user-pub-001');
    expect(grant).toBeDefined();
    expect(
      [...store.data.keys()].some((k) => k.includes(grant!.capability)),
    ).toBe(false);
    await expect(service.resolve(grant!.capability)).resolves.toMatchObject({
      userPublicId: 'user-pub-001',
    });
  });

  it('rejects arbitrary or malformed capabilities', async () => {
    const service = new VerificationWaitService(
      memoryStore() as never,
      config(true),
    );
    await expect(service.resolve('a'.repeat(43))).resolves.toBeNull();
    await expect(service.resolve('short')).resolves.toBeNull();
    await expect(service.resolve('someone@example.com')).resolves.toBeNull();
  });

  it('does not fail the caller when the store is unavailable', async () => {
    const store = memoryStore();
    store.set.mockRejectedValueOnce(new Error('valkey down'));
    const service = new VerificationWaitService(store as never, config(true));
    await expect(service.issue('user-pub-001')).resolves.toBeUndefined();
  });
});
