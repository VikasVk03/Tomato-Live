import { buildApp } from './app.js';
import { parseEnv } from './config/env.js';
import { createDbPool, pingDatabase } from './infrastructure/database/pool.js';
import { createOutboxRepository } from './infrastructure/outbox/outbox.repository.js';
import { createRedisClient, pingRedis } from './infrastructure/redis/client.js';
import { createRedisGeoIndex } from './infrastructure/redis/geo-index.js';
import { createAuthRepository } from './modules/auth/auth.repository.js';
import { createHaversineEtaCalculator } from './modules/delivery/eta-calculator.js';
import { createOsrmEtaCalculator } from './modules/delivery/osrm-eta-calculator.js';
import { createDispatchRepository } from './modules/dispatch/dispatch.repository.js';
import { createDispatchService } from './modules/dispatch/dispatch.service.js';
import { createEvalSeeder } from './modules/evaluation/eval.service.js';
import { createOrdersRepository } from './modules/orders/orders.repository.js';
import { createOrdersService } from './modules/orders/orders.service.js';
import { createPaymentsRepository } from './modules/payments/payments.repository.js';
import { createPaymentsService } from './modules/payments/payments.service.js';
import { createRestaurantsRepository } from './modules/restaurants/restaurants.repository.js';
import { createRestaurantsService } from './modules/restaurants/restaurants.service.js';
import { createRidersRepository } from './modules/riders/riders.repository.js';
import { createRidersService } from './modules/riders/riders.service.js';
import { createGeminiSupportAdapter } from './modules/support/support.llm.js';
import { createSupportRepository } from './modules/support/support.repository.js';
import { createSupportService } from './modules/support/support.service.js';
import { createRedisTrackingPubSub } from './modules/tracking/tracking.pubsub.js';
import {
  createTrackingRepository,
  createTrackingService,
} from './modules/tracking/tracking.service.js';
import { systemClock } from './shared/clock.js';
import { startAllWorkers, type WorkerHandle } from './workers/start-workers.js';

async function main(): Promise<void> {
  const env = parseEnv();
  const pool = createDbPool(env);
  const redis = createRedisClient(env);
  const redisSub = createRedisClient(env);
  const geoIndex = createRedisGeoIndex(redis);
  const trackingPubSub = createRedisTrackingPubSub(redis, redisSub);
  const etaCalculator = env.OSRM_BASE_URL
    ? createOsrmEtaCalculator({
        baseUrl: env.OSRM_BASE_URL,
        avgSpeedKmh: env.AVG_SPEED_KMH,
        timeoutMs: env.OSRM_TIMEOUT_MS,
        cacheTtlSec: env.OSRM_CACHE_TTL_SEC,
      })
    : createHaversineEtaCalculator(env.AVG_SPEED_KMH);

  const authRepo = createAuthRepository(pool);
  const restaurantsRepo = createRestaurantsRepository(pool);
  const outboxRepo = createOutboxRepository(pool);
  const ordersRepo = createOrdersRepository(pool);
  const paymentsRepo = createPaymentsRepository();
  const ridersRepo = createRidersRepository(pool);
  const dispatchRepo = createDispatchRepository(pool);
  const trackingRepo = createTrackingRepository(pool);
  const supportRepo = createSupportRepository(pool);

  const trackingService = createTrackingService({
    repo: trackingRepo,
    geoIndex,
    etaCalculator,
    clock: systemClock,
  });

  const supportService = createSupportService({
    repo: supportRepo,
    trackingService,
    llmAdapter: env.LLM_API_KEY
      ? createGeminiSupportAdapter({
          apiKey: env.LLM_API_KEY,
          timeoutMs: env.LLM_TIMEOUT_MS,
        })
      : null,
    clock: systemClock,
  });

  const restaurantsService = createRestaurantsService(restaurantsRepo);

  const ordersService = createOrdersService({
    pool,
    repo: ordersRepo,
    outboxRepo,
    restaurantsRepo,
    onStatusChanged: async ({ orderId, status, updatedAt }) => {
      await trackingPubSub.publish(orderId, {
        event: 'order_status',
        data: { order_id: orderId, status, updated_at: updatedAt },
      });
    },
  });

  const paymentsService = createPaymentsService({
    pool,
    repo: paymentsRepo,
    webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
    replayToleranceSec: env.WEBHOOK_REPLAY_TOLERANCE_SEC,
    clock: systemClock,
  });

  const ridersService = createRidersService({
    repo: ridersRepo,
    geoIndex,
    clock: systemClock,
    offlineSec: env.RIDER_OFFLINE_SEC,
    onLocationUpdated: async ({ riderId, orderIds, lat, lng, receivedAt }) => {
      for (const orderId of orderIds) {
        await trackingPubSub.publish(orderId, {
          event: 'rider_location',
          data: { order_id: orderId, rider_id: riderId, lat, lng, received_at: receivedAt },
        });
        const eta = await trackingService.computeEtaForOrder(orderId, { lat, lng });
        if (eta) {
          await trackingPubSub.publish(orderId, {
            event: 'eta_update',
            data: { order_id: orderId, ...eta },
          });
        }
      }
    },
  });

  const dispatchService = createDispatchService({
    repo: dispatchRepo,
    geoIndex,
    offerTimeoutSec: env.OFFER_TIMEOUT_SEC,
    offlineSec: env.RIDER_OFFLINE_SEC,
    initialRadiusKm: env.DISPATCH_INITIAL_RADIUS_KM,
    maxRadiusKm: env.DISPATCH_MAX_RADIUS_KM,
    onOrderAssigned: async (assignment) => {
      const loc = await geoIndex.getRiderLocation(assignment.rider_id);
      if (loc) {
        await trackingPubSub.publish(assignment.order_id, {
          event: 'rider_location',
          data: {
            order_id: assignment.order_id,
            rider_id: assignment.rider_id,
            lat: loc.lat,
            lng: loc.lng,
            received_at: new Date(loc.receivedAtMs).toISOString(),
          },
        });
        const eta = await trackingService.computeEtaForOrder(assignment.order_id, {
          lat: loc.lat,
          lng: loc.lng,
        });
        if (eta) {
          await trackingPubSub.publish(assignment.order_id, {
            event: 'eta_update',
            data: { order_id: assignment.order_id, ...eta },
          });
        }
      }
    },
  });

  let shuttingDown = false;
  let signTokenRef:
    | ((payload: import('./modules/auth/auth.types.js').AuthTokenPayload) => string)
    | null = null;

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
    restaurantsService,
    ordersService,
    paymentsService,
    ridersService,
    dispatchService,
    tracking: { service: trackingService, pubsub: trackingPubSub },
    supportService,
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
    await Promise.all([redis.connect(), redisSub.connect()]);
  } catch (err) {
    app.log.warn({ err }, 'Initial Redis connection failed; /ready will report not_ready');
  }

  let embeddedWorkers: WorkerHandle | null = null;
  if (env.ENABLE_EMBEDDED_WORKER) {
    embeddedWorkers = startAllWorkers({
      env,
      pool,
      geoIndex,
      log: {
        info: (obj, msg) => app.log.info(obj as object, msg),
        warn: (obj, msg) => app.log.warn(obj as object, msg),
        error: (obj, msg) => app.log.error(obj as object, msg),
      },
    });
    app.log.info('Embedded dispatch workers started inside API process');
  }

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'Graceful shutdown initiated');
    try {
      if (embeddedWorkers) {
        await embeddedWorkers.stop();
      }
      await app.close();
      await Promise.allSettled([redisSub.quit(), redis.quit(), pool.end()]);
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
