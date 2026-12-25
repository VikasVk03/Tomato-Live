import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createDbPool, pingDatabase } from './infrastructure/database/pool.js';
import { createRedisClient, pingRedis } from './infrastructure/redis/client.js';
import { createAuthRepository } from './modules/auth/auth.repository.js';
import { createEvalSeeder } from './modules/evaluation/eval.service.js';

async function main(): Promise<void> {
  const env = parseEnv();
  const pool = createDbPool(env);
  const redis = createRedisClient(env);
  const authRepo = createAuthRepository(pool);

  let shuttingDown = false;
  let signTokenRef: ((payload: import('./modules/auth/auth.types.js').AuthTokenPayload) => string) | null = null;

  const evalSeeder = createEvalSeeder(pool, (payload) => {
    if (!signTokenRef) {
      throw new Error('JWT signer is not initialized yet.');
    }
    return signTokenRef(payload);
  });

  const app = await buildApp({
    env,
    authRepo,
    evalSeeder,
    health: {
      checkDb: () =>
        pingDatabase(pool, (err) => app.log.warn({ err }, 'Database readiness check failed')),
      checkRedis: () =>
        pingRedis(redis, (err) => app.log.warn({ err }, 'Redis readiness check failed')),
      isShuttingDown: () => shuttingDown,
    },
  });

  signTokenRef = (payload) => app.jwt.sign(payload);

  const dbBootOk = await pingDatabase(pool, (err) =>
    app.log.warn({ err }, 'Initial PostgreSQL connection failed; /ready will report not_ready')
  );
  if (dbBootOk) {
    app.log.info('PostgreSQL connection verified');
  }

  try {
    await redis.connect();
  } catch (err) {
    app.log.warn({ err }, 'Initial Redis connection failed; /ready will report not_ready');
  }

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Graceful shutdown initiated');
    try {
      await app.close();
      await Promise.allSettled([redis.quit(), pool.end()]);
      app.log.info('Shutdown complete');
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'Error during graceful shutdown');
      process.exit(1);
    }
  };

  process.once('SIGTERM', () => void shutdown('SIGTERM'));
  process.once('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ port: env.PORT, host: process.env.HOST || '0.0.0.0' });
  app.log.info(
    { port: env.PORT, evalHooksEnabled: env.ENABLE_EVAL_HOOKS },
    'Tomato Live API listening'
  );
}

main().catch((err) => {
  process.stderr.write(`${err instanceof Error ? (err.stack ?? err.message) : String(err)}\n`);
  process.exit(1);
});
