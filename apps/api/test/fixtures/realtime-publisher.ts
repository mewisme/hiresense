/**
 * Child-process publisher used by realtime.e2e-spec.ts. Behaves like the worker:
 * its own process, real Valkey bus, no HTTP server.
 *
 * Usage: ts-node --transpile-only realtime-publisher.ts '<json publication>'
 * Env: HIRESENSE_REALTIME_TEST_VALKEY_URL, HIRESENSE_REALTIME_TEST_PREFIX
 */
import { ConfigService } from '@nestjs/config';
import { parseValkeyUrl } from '../../src/config/queue.config';
import { RealtimePublisherService } from '../../src/infrastructure/realtime/realtime-publisher.service';
import { RealtimeValkeyClient } from '../../src/infrastructure/realtime/realtime-valkey.client';
import { ValkeyRealtimeBus } from '../../src/infrastructure/realtime/valkey-realtime.bus';

async function main() {
  const url = process.env.HIRESENSE_REALTIME_TEST_VALKEY_URL;
  const prefix = process.env.HIRESENSE_REALTIME_TEST_PREFIX;
  const raw = process.argv[2];
  if (!url || !prefix || !raw) throw new Error('missing publisher inputs');
  const parsed = parseValkeyUrl(url);
  const config = new ConfigService({
    queue: {
      host: parsed.host,
      port: parsed.port,
      database: parsed.database ?? 0,
      tls: parsed.tls ?? false,
      prefix,
    },
    realtime: { enabled: true },
  });
  const valkey = new RealtimeValkeyClient(config);
  const publisher = new RealtimePublisherService(
    new ValkeyRealtimeBus(valkey),
    config,
  );
  await publisher.publish(JSON.parse(raw));
  await valkey.onModuleDestroy();
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  },
);
