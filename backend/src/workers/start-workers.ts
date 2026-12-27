import type pg from 'pg';
import type { AppEnv } from '../config/env.js';
import { createOutboxRepository } from '../infrastructure/outbox/outbox.repository.js';
import {
  buildBullMqConnection,
  createDispatchQueue,
  createOfferExpiryQueue,
} from '../infrastructure/queue/bullmq.js';
import type { GeoIndex } from '../infrastructure/redis/geo-index.js';
import { createDispatchRepository } from '../modules/dispatch/dispatch.repository.js';
import { createDispatchService } from '../modules/dispatch/dispatch.service.js';
import { createDispatchWorker } from './dispatch.worker.js';
import { createOfferExpiryWorker, startOverdueOfferSweep } from './offer-expiry.worker.js';
import { startOutboxPublisher } from './outbox.worker.js';

export interface WorkerHandle {
  stop: () => Promise<void>;
}

/**
 * Starts the outbox publisher, BullMQ dispatch worker, offer-expiry worker,
 * and overdue offer sweep. Reusable in both standalone `src/worker.ts` and
 * embedded free-tier single-service mode (`ENABLE_EMBEDDED_WORKER=true`).
 */
export function startAllWorkers(params: {
  env: AppEnv;
  pool: pg.Pool;
  geoIndex: GeoIndex;
  log?: {
    info: (obj: unknown, msg: string) => void;
    warn: (obj: unknown, msg: string) => void;
    error: (obj: unknown, msg: string) => void;
  };
}): WorkerHandle {
  const { env, pool, geoIndex, log } = params;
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
    onOfferCreated: async (offer) => {
      await expiryQueue.add(
        'expire-offer',
        {
          offer_id: offer.offerId,
          order_id: offer.orderId,
          rider_id: offer.riderId,
          excluded_rider_ids: offer.excludedRiderIds,
          attempt: offer.attempt,
          ...(offer.requestId ? { request_id: offer.requestId } : {}),
        },
        {
          delay: env.OFFER_TIMEOUT_SEC * 1000,
          jobId: `expiry_${offer.offerId}`,
        }
      );
    },
  });

  const outboxPublisher = startOutboxPublisher({ pool, outboxRepo, dispatchQueue, log });
  const dispatchWorker = createDispatchWorker({ connection: bullConn, dispatchService, log });
  const expiryWorker = createOfferExpiryWorker({ connection: bullConn, dispatchService, log });
  const sweep = startOverdueOfferSweep({ dispatchService, log });

  return {
    async stop() {
      sweep.stop();
      await outboxPublisher.stop();
      await Promise.allSettled([dispatchWorker.close(), expiryWorker.close()]);
      await Promise.allSettled([dispatchQueue.close(), expiryQueue.close()]);
    },
  };
}
