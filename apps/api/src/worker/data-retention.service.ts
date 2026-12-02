import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Prisma } from '../generated/prisma/client';
import {
  resolveRetentionConfig,
  type RetentionConfiguration,
} from '../config/retention.config';
import { PrismaService } from '../infrastructure/database/prisma.service';
import { MetricsService } from '../infrastructure/metrics/metrics.service';
import { FileStorageService } from '../modules/files/file-storage.service';

const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const FIRST_RUN_DELAY_MS = 60_000;

export type RetentionSummary = Record<string, number>;

/**
 * Daily, bounded purge of expired operational rows. Every target deletes in
 * batches of `batchSize` rows and stops after `maxBatches` batches per run, so a
 * large backlog drains over several runs without long locks. Deletes are
 * idempotent, so concurrent worker replicas are safe. FK order: deliveries
 * (cascading their items) before events (cascading notifications) before
 * sessions (cascading push subscriptions, which deliveries restrict).
 */
@Injectable()
export class DataRetentionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DataRetentionService.name);
  private config: RetentionConfiguration = resolveRetentionConfig();
  private timer?: NodeJS.Timeout;
  private firstRun?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: FileStorageService,
    private readonly metrics: MetricsService,
  ) {}

  onModuleInit(): void {
    this.config = resolveRetentionConfig();
    if (!this.config.enabled) {
      this.logger.log('Data retention disabled: job not scheduled');
      return;
    }
    this.firstRun = setTimeout(() => void this.run(), FIRST_RUN_DELAY_MS);
    this.firstRun.unref();
    this.timer = setInterval(() => void this.run(), this.config.intervalMs);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearTimeout(this.firstRun);
    clearInterval(this.timer);
  }

  async run(
    now: Date = new Date(),
    config: RetentionConfiguration = this.config,
  ): Promise<RetentionSummary> {
    const summary: RetentionSummary = {};
    if (this.running) return summary;
    this.running = true;
    try {
      const before = (ms: number) => new Date(now.getTime() - ms);
      const batch = Prisma.raw(String(config.batchSize));
      const sessionCutoff = before(config.authSessionDays * DAY_MS);
      const tokenCutoff = before(config.authTokenDays * DAY_MS);
      const notificationCutoff = before(config.notificationDays * DAY_MS);
      const embeddingCutoff = before(config.embeddingDays * DAY_MS);

      const targets: Array<[string, () => Promise<number>]> = [
        [
          'notification_deliveries',
          () =>
            this.purgeSql(
              config,
              Prisma.sql`DELETE FROM notification_deliveries WHERE id IN (
                SELECT id FROM notification_deliveries
                WHERE status IN ('SUCCEEDED', 'FAILED', 'SKIPPED')
                  AND updated_at < ${notificationCutoff}::timestamptz
                ORDER BY id LIMIT ${batch})`,
            ),
        ],
        [
          'notification_events',
          () =>
            this.purgeSql(
              config,
              Prisma.sql`DELETE FROM notification_events e WHERE e.id IN (
                SELECT x.id FROM notification_events x
                WHERE x.status IN ('SUCCEEDED', 'FAILED')
                  AND x.created_at < ${notificationCutoff}::timestamptz
                  AND NOT EXISTS (
                    SELECT 1 FROM notifications n
                    JOIN notification_delivery_items i ON i.notification_id = n.id
                    JOIN notification_deliveries d ON d.id = i.delivery_id
                    WHERE n.event_id = x.id AND d.status IN ('PENDING', 'PROCESSING'))
                ORDER BY x.id LIMIT ${batch})`,
            ),
        ],
        [
          'auth_sessions',
          () =>
            this.purgeSql(
              config,
              Prisma.sql`DELETE FROM auth_sessions WHERE id IN (
                SELECT s.id FROM auth_sessions s
                WHERE (s.expires_at < ${sessionCutoff}::timestamptz
                    OR s.revoked_at < ${sessionCutoff}::timestamptz)
                  AND NOT EXISTS (
                    SELECT 1 FROM web_push_subscriptions p
                    JOIN notification_deliveries d ON d.subscription_id = p.id
                    WHERE p.session_id = s.id)
                ORDER BY s.id LIMIT ${batch})`,
            ),
        ],
        [
          'auth_tokens',
          () =>
            this.purgeSql(
              config,
              Prisma.sql`DELETE FROM auth_tokens WHERE id IN (
                SELECT id FROM auth_tokens
                WHERE consumed_at < ${tokenCutoff}::timestamptz
                   OR expires_at < ${tokenCutoff}::timestamptz
                ORDER BY id LIMIT ${batch})`,
            ),
        ],
        [
          'embedding_records',
          () =>
            this.purgeSql(
              config,
              Prisma.sql`DELETE FROM embedding_records WHERE id IN (
                SELECT id FROM embedding_records
                WHERE superseded_at IS NOT NULL
                  AND superseded_at < ${embeddingCutoff}::timestamptz
                ORDER BY id LIMIT ${batch})`,
            ),
        ],
        [
          'file_objects',
          () =>
            this.purgeStaleUploads(
              config,
              before(config.uploadHours * HOUR_MS),
            ),
        ],
      ];
      if (config.auditDays > 0) {
        const auditCutoff = before(config.auditDays * DAY_MS);
        targets.push([
          'audit_events',
          () =>
            this.purgeSql(
              config,
              Prisma.sql`DELETE FROM audit_events WHERE id IN (
                SELECT id FROM audit_events
                WHERE created_at < ${auditCutoff}::timestamptz
                ORDER BY id LIMIT ${batch})`,
            ),
        ]);
      }

      for (const [target, purge] of targets) {
        try {
          const deleted = await purge();
          summary[target] = deleted;
          this.metrics.observeRetentionDeleted(target, deleted);
        } catch (error) {
          this.logger.error(
            `Retention purge of ${target} failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      this.logger.log(
        `Data retention run finished: ${JSON.stringify(summary)}`,
      );
      return summary;
    } finally {
      this.running = false;
    }
  }

  private async purgeSql(
    config: RetentionConfiguration,
    statement: Prisma.Sql,
  ): Promise<number> {
    let total = 0;
    for (let batch = 0; batch < config.maxBatches; batch += 1) {
      const deleted = Number(await this.prisma.$executeRaw(statement));
      total += deleted;
      if (deleted < config.batchSize) break;
    }
    return total;
  }

  /**
   * Abandoned uploads: remove the physical object, then mark the row deleted.
   * A row whose storage delete fails is skipped (cursor moves past it) and is
   * retried by the next run.
   */
  private async purgeStaleUploads(
    config: RetentionConfiguration,
    cutoff: Date,
  ): Promise<number> {
    let total = 0;
    let cursor = 0n;
    for (let batch = 0; batch < config.maxBatches; batch += 1) {
      const stale = await this.prisma.fileObject.findMany({
        where: {
          status: 'UPLOADING',
          createdAt: { lt: cutoff },
          id: { gt: cursor },
        },
        select: { id: true },
        orderBy: { id: 'asc' },
        take: config.batchSize,
      });
      for (const { id } of stale) {
        cursor = id;
        try {
          await this.files.delete(id);
          total += 1;
        } catch (error) {
          this.logger.warn(
            `Stale upload ${id} cleanup failed: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      if (stale.length < config.batchSize) break;
    }
    return total;
  }
}
