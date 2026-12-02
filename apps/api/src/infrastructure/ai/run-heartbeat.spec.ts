import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { RunClaimLostError, RunHeartbeat } from './run-heartbeat';

afterEach(() => jest.useRealTimers());

describe('RunHeartbeat', () => {
  it('beats on the interval and stays owned while the claim holds', async () => {
    jest.useFakeTimers();
    const beat = jest.fn(async () => true);
    const heartbeat = new RunHeartbeat(1_000, beat, jest.fn());
    await jest.advanceTimersByTimeAsync(3_000);
    expect(beat).toHaveBeenCalledTimes(3);
    expect(heartbeat.lost).toBe(false);
    expect(() => heartbeat.assertOwned()).not.toThrow();
    heartbeat.stop();
  });

  it('marks the claim lost, stops beating and fails the ownership checkpoint', async () => {
    jest.useFakeTimers();
    const beat = jest.fn(async () => false);
    const heartbeat = new RunHeartbeat(1_000, beat, jest.fn());
    await jest.advanceTimersByTimeAsync(5_000);
    expect(beat).toHaveBeenCalledTimes(1);
    expect(heartbeat.lost).toBe(true);
    expect(() => heartbeat.assertOwned()).toThrow(RunClaimLostError);
  });

  it('aborts its signal when the claim is lost, not while owned', async () => {
    jest.useFakeTimers();
    const owned = new RunHeartbeat(1_000, async () => true, jest.fn());
    const lost = new RunHeartbeat(1_000, async () => false, jest.fn());
    await jest.advanceTimersByTimeAsync(1_000);
    expect(owned.signal.aborted).toBe(false);
    expect(lost.signal.aborted).toBe(true);
    owned.stop();
  });

  it('survives a transient heartbeat error and keeps beating', async () => {
    jest.useFakeTimers();
    const onError = jest.fn();
    const beat = jest
      .fn<() => Promise<boolean>>()
      .mockRejectedValueOnce(new Error('db blip'))
      .mockResolvedValue(true);
    const heartbeat = new RunHeartbeat(1_000, beat, onError);
    await jest.advanceTimersByTimeAsync(2_000);
    expect(onError).toHaveBeenCalledTimes(1);
    expect(beat).toHaveBeenCalledTimes(2);
    expect(heartbeat.lost).toBe(false);
    heartbeat.stop();
  });

  it('stops scheduling after stop()', async () => {
    jest.useFakeTimers();
    const beat = jest.fn(async () => true);
    const heartbeat = new RunHeartbeat(1_000, beat, jest.fn());
    heartbeat.stop();
    await jest.advanceTimersByTimeAsync(5_000);
    expect(beat).not.toHaveBeenCalled();
  });
});
