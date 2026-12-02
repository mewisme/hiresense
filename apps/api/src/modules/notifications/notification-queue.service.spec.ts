import { describe, expect, it, jest } from '@jest/globals';
import type { Job, Queue } from 'bullmq';
import {
  NOTIFICATION_DELIVERY_JOB,
  NOTIFICATION_EVENT_JOB,
  NOTIFICATION_FAILED_JOB_RETENTION,
  NotificationQueueService,
  type NotificationJobPayload,
} from './notification-queue.service';

type JobState = 'waiting' | 'active' | 'delayed' | 'completed' | 'failed';
type Bulk = Array<{
  name: string;
  data: NotificationJobPayload;
  opts: Record<string, unknown>;
}>;

function createService() {
  const getJob = jest.fn(
    async (
      _jobId: string,
    ): Promise<Job<NotificationJobPayload, void, string> | undefined> =>
      undefined,
  );
  const addBulk = jest.fn(async (_jobs: Bulk) => []);
  const queue = { getJob, addBulk } as unknown as Queue<
    NotificationJobPayload,
    void,
    string
  >;
  const service = Object.create(
    NotificationQueueService.prototype,
  ) as NotificationQueueService;
  Object.assign(service, { queue });
  return { service, getJob, addBulk };
}

function existingJob(state: JobState) {
  const remove = jest.fn(async () => undefined);
  const job = {
    getState: jest.fn(async () => state),
    remove,
  } as unknown as Job<NotificationJobPayload, void, string>;
  return { job, remove };
}

describe('NotificationQueueService', () => {
  it('adds new event jobs in one bulk call with fixed ids and bounded failure retention', async () => {
    const { service, getJob, addBulk } = createService();

    await service.enqueueEvents(['Event00000001', 'Event00000002']);

    expect(getJob).toHaveBeenCalledWith(
      `${NOTIFICATION_EVENT_JOB}__Event00000001`,
    );
    expect(addBulk).toHaveBeenCalledTimes(1);
    expect(addBulk.mock.calls[0]![0]).toEqual([
      {
        name: NOTIFICATION_EVENT_JOB,
        data: { version: 1, id: 'Event00000001' },
        opts: expect.objectContaining({
          jobId: `${NOTIFICATION_EVENT_JOB}__Event00000001`,
          removeOnFail: NOTIFICATION_FAILED_JOB_RETENTION,
        }),
      },
      expect.objectContaining({ data: { version: 1, id: 'Event00000002' } }),
    ]);
    expect(NOTIFICATION_FAILED_JOB_RETENTION).toEqual({
      age: 604800,
      count: 5000,
    });
  });

  it('does not touch the queue for an empty batch', async () => {
    const { service, getJob, addBulk } = createService();

    await service.enqueueEvents([]);
    await service.enqueueDeliveries([]);

    expect(getJob).not.toHaveBeenCalled();
    expect(addBulk).not.toHaveBeenCalled();
  });

  it.each(['waiting', 'active', 'delayed'] as const)(
    'reuses a %s job instead of enqueueing a duplicate',
    async (state) => {
      const { service, getJob, addBulk } = createService();
      const { job, remove } = existingJob(state);
      getJob.mockResolvedValue(job);

      await service.enqueueEvents(['Event00000001']);
      await service.enqueueDeliveries([
        { publicId: 'Deliv0000001', delayMs: 5_000 },
      ]);

      expect(addBulk).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    },
  );

  it.each(['failed', 'completed'] as const)(
    'removes a retained %s event job and adds a replacement',
    async (state) => {
      const { service, getJob, addBulk } = createService();
      const { job, remove } = existingJob(state);
      getJob.mockResolvedValue(job);

      await service.enqueueEvents(['Event00000001']);

      expect(remove).toHaveBeenCalledTimes(1);
      expect(addBulk).toHaveBeenCalledTimes(1);
      expect(remove.mock.invocationCallOrder[0]!).toBeLessThan(
        addBulk.mock.invocationCallOrder[0]!,
      );
    },
  );

  it('replaces a retained failed delivery job and keeps the requested delay', async () => {
    const { service, getJob, addBulk } = createService();
    const { job, remove } = existingJob('failed');
    getJob.mockResolvedValue(job);

    await service.enqueueDeliveries([
      { publicId: 'Deliv0000001', delayMs: 45_000 },
    ]);

    expect(remove).toHaveBeenCalledTimes(1);
    expect(addBulk.mock.calls[0]![0]).toEqual([
      {
        name: NOTIFICATION_DELIVERY_JOB,
        data: { version: 1, id: 'Deliv0000001' },
        opts: expect.objectContaining({
          jobId: `${NOTIFICATION_DELIVERY_JOB}__Deliv0000001`,
          delay: 45_000,
          removeOnFail: NOTIFICATION_FAILED_JOB_RETENTION,
        }),
      },
    ]);
  });

  it('omits the delay option for immediately due deliveries', async () => {
    const { service, addBulk } = createService();

    await service.enqueueDeliveries([{ publicId: 'Deliv0000001', delayMs: 0 }]);

    expect(addBulk.mock.calls[0]![0][0]!.opts).not.toHaveProperty('delay');
  });

  it('still adds the other jobs when one cannot be prepared, then reports the failure', async () => {
    const { service, getJob, addBulk } = createService();
    getJob.mockRejectedValueOnce(new Error('valkey hiccup'));

    await expect(
      service.enqueueEvents(['Event00000001', 'Event00000002']),
    ).rejects.toThrow('valkey hiccup');

    expect(addBulk.mock.calls[0]![0].map((job) => job.data.id)).toEqual([
      'Event00000002',
    ]);
  });

  it('propagates queue failures rather than reporting a successful enqueue', async () => {
    const { service, addBulk } = createService();
    addBulk.mockRejectedValueOnce(new Error('valkey unavailable'));

    await expect(service.enqueueEvents(['Event00000001'])).rejects.toThrow(
      'valkey unavailable',
    );
  });
});
