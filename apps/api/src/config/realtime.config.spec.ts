import { resolveRealtimeConfig } from './realtime.config';

describe('resolveRealtimeConfig', () => {
  it('defaults to disabled with bounded limits', () => {
    expect(resolveRealtimeConfig({})).toEqual({
      enabled: false,
      maxConnectionsPerSession: 8,
      maxSubscriptionsPerConnection: 64,
    });
  });

  it('rejects invalid values', () => {
    expect(() =>
      resolveRealtimeConfig({ BACKEND_REALTIME_ENABLED: 'yes' }),
    ).toThrow('BACKEND_REALTIME_ENABLED');
    expect(() =>
      resolveRealtimeConfig({
        BACKEND_REALTIME_MAX_CONNECTIONS_PER_SESSION: '65',
      }),
    ).toThrow('between 1 and 64');
    expect(() =>
      resolveRealtimeConfig({
        BACKEND_REALTIME_MAX_SUBSCRIPTIONS_PER_CONNECTION: '0',
      }),
    ).toThrow('between 1 and 256');
  });
});
