import { Worker, type ConnectionOptions } from 'bullmq';
import {
  DISPATCH_QUEUE_NAME,
  type DispatchJobPayload,
} from '../infrastructure/queue/bullmq.js';
import type { DispatchService } from '../modules/dispatch/dispatch.service.js';

export function createDispatchWorker(params: {
  connection: ConnectionOptions;
  dispatchService: DispatchService;
  concurrency?: number;
  log?: {
    info: (obj: unknown, msg: string) => void;
    warn: (obj: unknown, msg: string) => void;
    error: (obj: unknown, msg: string) => void;
  };
}): Worker<DispatchJobPayload> {
  const worker = new Worker<DispatchJobPayload>(
    DISPATCH_QUEUE_NAME,
    async (job) => {
      const outcome = await params.dispatchService.dispatchOrder({
        orderId: job.data.order_id,
        excludedRiderIds: job.data.excluded_rider_ids ?? [],
        attempt: job.data.attempt ?? 1,
        ...(job.data.radius_km ? { radiusKm: job.data.radius_km } : {}),
        ...(job.data.request_id ? { requestId: job.data.request_id } : {}),
      });

      params.log?.info(
        {
          job_id: job.id,
          order_id: job.data.order_id,
          outcome: outcome.status,
          offer_id: outcome.offerId,
          rider_id: outcome.riderId,
          ...(outcome.surgeMultiplier !== undefined
            ? { surge_multiplier: outcome.surgeMultiplier }
            : {}),
          ...(outcome.batchedWithOrderId
            ? { batched_with_order_id: outcome.batchedWithOrderId }
            : {}),
          request_id: job.data.request_id,
        },
        'Dispatch job processed'
      );

      if (outcome.status === 'NO_RIDER_FOUND') {
        params.log?.warn(
          { order_id: job.data.order_id, attempt: job.data.attempt },
          'No eligible rider found within max radius'
        );
      }

      return outcome;
    },
    {
      connection: params.connection,
      concurrency: params.concurrency ?? 10,
    }
  );

  worker.on('failed', (job, err) => {
    params.log?.error({ job_id: job?.id, err }, 'Dispatch worker job failed');
  });

  return worker;
}
