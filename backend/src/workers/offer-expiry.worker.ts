import { Worker, type ConnectionOptions } from 'bullmq';
import {
  OFFER_EXPIRY_QUEUE_NAME,
  type OfferExpiryJobPayload,
} from '../infrastructure/queue/bullmq.js';
import type { DispatchService } from '../modules/dispatch/dispatch.service.js';

export function createOfferExpiryWorker(params: {
  connection: ConnectionOptions;
  dispatchService: DispatchService;
  concurrency?: number;
  log?: {
    info: (obj: unknown, msg: string) => void;
    error: (obj: unknown, msg: string) => void;
  };
}): Worker<OfferExpiryJobPayload> {
  const worker = new Worker<OfferExpiryJobPayload>(
    OFFER_EXPIRY_QUEUE_NAME,
    async (job) => {
      const res = await params.dispatchService.expireOffer({
        offerId: job.data.offer_id,
        excludedRiderIds: job.data.excluded_rider_ids ?? [],
        attempt: job.data.attempt ?? 1,
        ...(job.data.request_id ? { requestId: job.data.request_id } : {}),
      });

      if (res.expired) {
        params.log?.info(
          {
            offer_id: job.data.offer_id,
            order_id: res.orderId,
            rider_id: res.riderId,
            request_id: job.data.request_id,
          },
          'Offer expired; capacity released and next dispatch enqueued'
        );
      }
      return res;
    },
    {
      connection: params.connection,
      concurrency: params.concurrency ?? 10,
    }
  );

  worker.on('failed', (job, err) => {
    params.log?.error({ job_id: job?.id, err }, 'Offer expiry job failed');
  });

  return worker;
}

export function startOverdueOfferSweep(params: {
  dispatchService: DispatchService;
  intervalMs?: number;
  log?: {
    info: (obj: unknown, msg: string) => void;
    error: (obj: unknown, msg: string) => void;
  };
}) {
  const intervalMs = params.intervalMs ?? 15_000;
  let stopped = false;

  const timer = setInterval(async () => {
    if (stopped) return;
    try {
      const count = await params.dispatchService.sweepOverdueOffers(50);
      if (count > 0) {
        params.log?.info({ expired_count: count }, 'Reconciliation sweep expired overdue offers');
      }
    } catch (err) {
      params.log?.error({ err }, 'Overdue offer reconciliation sweep failed');
    }
  }, intervalMs);

  return {
    stop() {
      stopped = true;
      clearInterval(timer);
    },
  };
}
