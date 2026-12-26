import type pg from 'pg';
import type { DbClient } from '../database/tx-manager.js';

export interface OutboxEventRecord {
  id: string;
  event_type: string;
  aggregate_type: string;
  aggregate_id: string;
  payload: Record<string, unknown>;
  occurred_at: Date;
  attempts: number;
}

export interface InsertOutboxInput {
  eventType: string;
  aggregateType: string;
  aggregateId: string;
  payload: Record<string, unknown>;
}

export interface OutboxRepository {
  insert(input: InsertOutboxInput, tx: pg.PoolClient): Promise<{ id: string }>;
  claimUnpublished(limit: number, tx: pg.PoolClient): Promise<OutboxEventRecord[]>;
  markPublished(id: string, tx: pg.PoolClient): Promise<void>;
  markFailed(id: string, errorMessage: string, retryDelaySec: number, db?: DbClient): Promise<void>;
}

export function createOutboxRepository(defaultDb: DbClient): OutboxRepository {
  return {
    async insert(input, tx) {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
         VALUES ($1, $2, $3, $4::jsonb)
         RETURNING id`,
        [input.eventType, input.aggregateType, input.aggregateId, JSON.stringify(input.payload)]
      );
      return { id: res.rows[0]!.id };
    },

    async claimUnpublished(limit, tx) {
      const res = await tx.query<OutboxEventRecord>(
        `SELECT id, event_type, aggregate_type, aggregate_id, payload, occurred_at, attempts
         FROM outbox_events
         WHERE published_at IS NULL
           AND next_attempt_at <= now()
         ORDER BY occurred_at ASC
         LIMIT $1
         FOR UPDATE SKIP LOCKED`,
        [limit]
      );
      return res.rows;
    },

    async markPublished(id, tx) {
      await tx.query(
        `UPDATE outbox_events
         SET published_at = now(), last_error = NULL
         WHERE id = $1`,
        [id]
      );
    },

    async markFailed(id, errorMessage, retryDelaySec, db = defaultDb) {
      await db.query(
        `UPDATE outbox_events
         SET attempts = attempts + 1,
             last_error = $2,
             next_attempt_at = now() + ($3 || ' seconds')::interval
         WHERE id = $1`,
        [id, errorMessage.slice(0, 1000), String(retryDelaySec)]
      );
    },
  };
}
