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

function createService() {
  const getJob = jest.fn(
    async (
      _jobId: string,
    ): Promise<Job<NotificationJobPayload, void, string> | undefined> =>
      undefined,
  );
  const add = jest.fn(async (..._args: unknown[]) => undefined);
  const queue = { getJob, add } as unknown as Queue<
    NotificationJobPayload,
    void,
    string
  >;
  const service = Object.create(
    NotificationQueueService.prototype,
  ) as NotificationQueueService;
  Object.assign(service, { queue });
  return { service, getJob, add };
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
  it('adds a new event job with its fixed id and bounded failure retention', async () => {
    const { service, getJob, add } = createService();

    await service.enqueueEvent('Event00000001');

    expect(getJob).toHaveBeenCalledWith(
      `${NOTIFICATION_EVENT_JOB}__Event00000001`,
    );
    expect(add).toHaveBeenCalledWith(
      NOTIFICATION_EVENT_JOB,
      { version: 1, id: 'Event00000001' },
      expect.objectContaining({
        jobId: `${NOTIFICATION_EVENT_JOB}__Event00000001`,
        removeOnFail: NOTIFICATION_FAILED_JOB_RETENTION,
      }),
    );
    expect(NOTIFICATION_FAILED_JOB_RETENTION).toEqual({
      age: 604800,
      count: 5000,
    });
  });

  it.each(['waiting', 'active', 'delayed'] as const)(
    'reuses a %s job instead of enqueueing a duplicate',
    async (state) => {
      const { service, getJob, add } = createService();
      const { job, remove } = existingJob(state);
      getJob.mockResolvedValue(job);

      await service.enqueueEvent('Event00000001');
      await service.enqueueDelivery('Deliv0000001', 5_000);

      expect(add).not.toHaveBeenCalled();
      expect(remove).not.toHaveBeenCalled();
    },
  );

  it.each(['failed', 'completed'] as const)(
    'removes a retained %s event job and adds a replacement',
    async (state) => {
      const { service, getJob, add } = createService();
      const { job, remove } = existingJob(state);
      getJob.mockResolvedValue(job);

      await service.enqueueEvent('Event00000001');

      expect(remove).toHaveBeenCalledTimes(1);
      expect(add).toHaveBeenCalledTimes(1);
      expect(remove.mock.invocationCallOrder[0]!).toBeLessThan(
        add.mock.invocationCallOrder[0]!,
      );
    },
  );

  it('replaces a retained failed delivery job and keeps the requested delay', async () => {
    const { service, getJob, add } = createService();
    const { job, remove } = existingJob('failed');
    getJob.mockResolvedValue(job);

    await service.enqueueDelivery('Deliv0000001', 45_000);

    expect(remove).toHaveBeenCalledTimes(1);
    expect(add).toHaveBeenCalledWith(
      NOTIFICATION_DELIVERY_JOB,
      { version: 1, id: 'Deliv0000001' },
      expect.objectContaining({
        jobId: `${NOTIFICATION_DELIVERY_JOB}__Deliv0000001`,
        delay: 45_000,
        removeOnFail: NOTIFICATION_FAILED_JOB_RETENTION,
      }),
    );
  });

  it('omits the delay option for immediately due deliveries', async () => {
    const { service, add } = createService();

    await service.enqueueDelivery('Deliv0000001');

    const options = add.mock.calls[0]![2];
    expect(options).not.toHaveProperty('delay');
  });

  it('propagates queue failures rather than reporting a successful enqueue', async () => {
    const { service, add } = createService();
    add.mockRejectedValueOnce(new Error('valkey unavailable'));

    await expect(service.enqueueEvent('Event00000001')).rejects.toThrow(
      'valkey unavailable',
    );
  });
});
