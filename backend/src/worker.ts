import { parseEnv } from './config/env.js';
import { createDbPool } from './infrastructure/database/pool.js';
import { createOutboxRepository } from './infrastructure/outbox/outbox.repository.js';
import {
  buildBullMqConnection,
  createDispatchQueue,
  createOfferExpiryQueue,
} from './infrastructure/queue/bullmq.js';
import { createRedisClient } from './infrastructure/redis/client.js';
import { createRedisGeoIndex } from './infrastructure/redis/geo-index.js';
import { createDispatchRepository } from './modules/dispatch/dispatch.repository.js';
import { createDispatchService } from './modules/dispatch/dispatch.service.js';
import { createDispatchWorker } from './workers/dispatch.worker.js';
import {
  createOfferExpiryWorker,
  startOverdueOfferSweep,
} from './workers/offer-expiry.worker.js';
import { startOutboxPublisher } from './workers/outbox.worker.js';

const log = {
  info: (obj: unknown, msg: string) =>
    process.stdout.write(`${JSON.stringify({ level: 'info', service: 'tomato-live-worker', ...(obj as object), msg })}\n`),
  warn: (obj: unknown, msg: string) =>
    process.stdout.write(`${JSON.stringify({ level: 'warn', service: 'tomato-live-worker', ...(obj as object), msg })}\n`),
  error: (obj: unknown, msg: string) =>
    process.stderr.write(`${JSON.stringify({ level: 'error', service: 'tomato-live-worker', ...(obj as object), msg })}\n`),
};

async function main(): Promise<void> {
  const env = parseEnv();
  const pool = createDbPool(env);
  const redis = createRedisClient(env);
  await redis.connect();

  const geoIndex = createRedisGeoIndex(redis);
  const outboxRepo = createOutboxRepository(pool);
  const dispatchRepo = createDispatchRepository(pool);

  const bullConn = buildBullMqConnection(env.REDIS_URL);
  const dispatchQueue = createDispatchQueue(bullConn);
  const expiryQueue = createOfferExpiryQueue(bullConn);

  const dispatchService = createDispatchService({
    repo: dispatchRepo,
    geoIndex,
    offerTimeoutSec: env.OFFER_TIMEOUT_SEC,
    offlineSec: env.RIDER_OFFLINE_SEC,
    initialRadiusKm: env.DISPATCH_INITIAL_RADIUS_KM,
    maxRadiusKm: env.DISPATCH_MAX_RADIUS_KM,
    onOfferCreated: async (params) => {
      await expiryQueue.add(
        'expire-offer',
        {
          offer_id: params.offerId,
          order_id: params.orderId,
          rider_id: params.riderId,
          excluded_rider_ids: params.excludedRiderIds,
          attempt: params.attempt,
          ...(params.requestId ? { request_id: params.requestId } : {}),
        },
        {
          delay: env.OFFER_TIMEOUT_SEC * 1000,
          jobId: `expiry_${params.offerId}`,
        }
      );
    },
  });

  const outboxPublisher = startOutboxPublisher({
    pool,
    outboxRepo,
    dispatchQueue,
    log,
  });

  const dispatchWorker = createDispatchWorker({
    connection: bullConn,
    dispatchService,
    log,
  });

  const expiryWorker = createOfferExpiryWorker({
    connection: bullConn,
    dispatchService,
    log,
  });

  const sweep = startOverdueOfferSweep({
    dispatchService,
    log,
  });

  log.info({ offerTimeoutSec: env.OFFER_TIMEOUT_SEC }, 'Tomato Live worker process started');

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'Worker graceful shutdown initiated');
    sweep.stop();
    await outboxPublisher.stop();
    await Promise.allSettled([dispatchWorker.close(), expiryWorker.close()]);
    await Promise.allSettled([dispatchQueue.close(), expiryQueue.close(), redis.quit(), pool.end()]);
    log.info({}, 'Worker shutdown complete');
    process.exit(0);
  };

  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
