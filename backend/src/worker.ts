import { parseEnv } from './config/env.js';
import { createDbPool } from './infrastructure/database/pool.js';
import { createRedisClient } from './infrastructure/redis/client.js';
import { createRedisGeoIndex } from './infrastructure/redis/geo-index.js';
import { startAllWorkers } from './workers/start-workers.js';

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
  const workers = startAllWorkers({ env, pool, geoIndex, log });

  log.info({ offerTimeoutSec: env.OFFER_TIMEOUT_SEC }, 'Tomato Live worker process started');

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    log.info({ signal }, 'Worker graceful shutdown initiated');
    await workers.stop();
    await Promise.allSettled([redis.quit(), pool.end()]);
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
