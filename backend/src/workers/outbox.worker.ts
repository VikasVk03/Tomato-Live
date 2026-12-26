import type { Queue } from 'bullmq';
import type pg from 'pg';
import { withTransaction } from '../infrastructure/database/tx-manager.js';
import type { OutboxRepository } from '../infrastructure/outbox/outbox.repository.js';
import type { DispatchJobPayload } from '../infrastructure/queue/bullmq.js';

export interface OutboxPublisherOptions {
  pool: pg.Pool;
  outboxRepo: OutboxRepository;
  dispatchQueue: Queue<DispatchJobPayload>;
  pollIntervalMs?: number;
  batchSize?: number;
  log?: {
    info: (obj: unknown, msg: string) => void;
    warn: (obj: unknown, msg: string) => void;
    error: (obj: unknown, msg: string) => void;
  };
}

export function startOutboxPublisher(opts: OutboxPublisherOptions) {
  const intervalMs = opts.pollIntervalMs ?? 200;
  const batchSize = opts.batchSize ?? 50;
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let running = false;

  const tick = async (): Promise<void> => {
    if (stopped || running) return;
    running = true;
    try {
      await withTransaction(opts.pool, async (tx) => {
        const events = await opts.outboxRepo.claimUnpublished(batchSize, tx);
        for (const event of events) {
          if (event.event_type === 'DispatchRequested') {
            const payload = event.payload as unknown as DispatchJobPayload;
            try {
              await opts.dispatchQueue.add('dispatch-order', payload, {
                jobId: `outbox_${event.id}`, // deterministic ID prevents duplicate queueing
              });
              await opts.outboxRepo.markPublished(event.id, tx);
              opts.log?.info(
                { outbox_id: event.id, order_id: payload.order_id, request_id: payload.request_id },
                'Published DispatchRequested outbox event'
              );
            } catch (err) {
              const msg = err instanceof Error ? err.message : String(err);
              await opts.outboxRepo.markFailed(event.id, msg, 5, tx);
              opts.log?.warn({ outbox_id: event.id, err }, 'Failed to publish outbox event; will retry');
            }
          } else {
            await opts.outboxRepo.markPublished(event.id, tx);
          }
        }
      });
    } catch (err) {
      opts.log?.error({ err }, 'Outbox publisher tick failed');
    } finally {
      running = false;
      if (!stopped) {
        timer = setTimeout(() => void tick(), intervalMs);
      }
    }
  };

  void tick();

  return {
    async stop(): Promise<void> {
      stopped = true;
      if (timer) clearTimeout(timer);
      while (running) {
        await new Promise((r) => setTimeout(r, 25));
      }
    },
  };
}
