import { afterEach, describe, expect, it } from '@jest/globals';
import { appConfig } from './app.config';

const originalApiPort = process.env.API_PORT;
const originalPort = process.env.PORT;

afterEach(() => {
  if (originalApiPort === undefined) delete process.env.API_PORT;
  else process.env.API_PORT = originalApiPort;
  if (originalPort === undefined) delete process.env.PORT;
  else process.env.PORT = originalPort;
});

describe('appConfig', () => {
  it('prefers API_PORT over generic PORT', () => {
    process.env.API_PORT = '4100';
    process.env.PORT = '4200';
    expect(appConfig().app.port).toBe(4100);
  });

  it('keeps PORT as a compatibility fallback', () => {
    delete process.env.API_PORT;
    process.env.PORT = '4200';
    expect(appConfig().app.port).toBe(4200);
  });
});
