import { randomUUID } from 'node:crypto';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { resolveQueueConfig } from '../../src/config/queue.config';
import { createQueueConnection } from '../../src/infrastructure/queue/queue.connection';
import {
  NOTIFICATION_DELIVERY_JOB,
  NOTIFICATION_EVENT_JOB,
  NOTIFICATIONS_QUEUE_NAME,
  NotificationQueueService,
} from '../../src/modules/notifications/notification-queue.service';

// Real Valkey/BullMQ recovery semantics. Every test uses its own random queue prefix and
// obliterates only that prefix's keys afterwards: no global flush, no shared state.
describe('Notification queue recovery against Valkey (e2e)', () => {
  jest.setTimeout(60_000);

  let prefix: string;
  let config: ConfigService;
  let service: NotificationQueueService;
  let inspector: Queue;
  const workers: Worker[] = [];

  function startWorker(processor: (publicId: string) => Promise<void>): Worker {
    const worker = new Worker(
      NOTIFICATIONS_QUEUE_NAME,
      async (job) => processor((job.data as { id: string }).id),
      { connection: createQueueConnection(config), prefix },
    );
    workers.push(worker);
    return worker;
  }

  beforeEach(() => {
    prefix = `hiresense-ci-nq-${randomUUID()}`;
    config = new ConfigService({ queue: { ...resolveQueueConfig(), prefix } });
    service = new NotificationQueueService(config);
    inspector = new Queue(NOTIFICATIONS_QUEUE_NAME, {
      connection: createQueueConnection(config),
      prefix,
    });
  });

  afterEach(async () => {
    await Promise.all(workers.splice(0).map((worker) => worker.close(true)));
    await inspector.obliterate({ force: true });
    await inspector.close();
    await service.onModuleDestroy();
  });

  it('replaces a retained failed delivery job once and then processes it exactly once', async () => {
    const jobId = `${NOTIFICATION_DELIVERY_JOB}__D1`;
    await service.enqueueDelivery('D1');

    const failing = startWorker(async () => {
      throw new Error('simulated delivery failure');
    });
    await new Promise((resolve) => failing.once('failed', resolve));
    await failing.close();
    expect(await (await inspector.getJob(jobId))?.getState()).toBe('failed');

    await service.enqueueDelivery('D1');
    expect(await (await inspector.getJob(jobId))?.getState()).toBe('waiting');
    const counts = await inspector.getJobCounts('waiting', 'failed');
    expect(counts).toMatchObject({ waiting: 1, failed: 0 });

    const processed: string[] = [];
    const succeeding = startWorker(async (id) => {
      processed.push(id);
    });
    await new Promise((resolve) => succeeding.once('completed', resolve));
    expect(processed).toEqual(['D1']);
    expect(await inspector.getJob(jobId)).toBeUndefined();
  });

  it('replaces a retained failed event job the same way', async () => {
    const jobId = `${NOTIFICATION_EVENT_JOB}__E1`;
    await service.enqueueEvent('E1');
    const failing = startWorker(async () => {
      throw new Error('simulated fan-out failure');
    });
    await new Promise((resolve) => failing.once('failed', resolve));
    await failing.close();

    await service.enqueueEvent('E1');
    expect(await (await inspector.getJob(jobId))?.getState()).toBe('waiting');
    expect(await inspector.getJobCounts('failed')).toMatchObject({ failed: 0 });
  });

  it('keeps a single job when duplicates arrive while waiting, delayed, or active', async () => {
    await service.enqueueEvent('E2');
    await service.enqueueEvent('E2');
    await service.enqueueDelivery('D2', 60_000);
    await service.enqueueDelivery('D2', 60_000);
    expect(await inspector.getJobCounts('waiting', 'delayed')).toMatchObject({
      waiting: 1,
      delayed: 1,
    });

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started!: () => void;
    const running = new Promise<void>((resolve) => {
      started = resolve;
    });
    const worker = startWorker(async () => {
      started();
      await gate;
    });
    await running;
    await service.enqueueEvent('E2');
    expect(await inspector.getJobCounts('active', 'waiting')).toMatchObject({
      active: 1,
      waiting: 0,
    });

    const completed = new Promise((resolve) =>
      worker.once('completed', resolve),
    );
    release();
    await completed;
  });
});
