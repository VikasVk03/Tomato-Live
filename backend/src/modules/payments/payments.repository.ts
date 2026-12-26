import type pg from 'pg';

export interface ClaimWebhookEventInput {
  provider: string;
  providerEventId: string;
  eventType: string;
  payload: unknown;
}

export interface PaymentsRepository {
  claimWebhookEvent(
    input: ClaimWebhookEventInput,
    tx: pg.PoolClient
  ): Promise<{ inserted: boolean; id?: string }>;
  findOrderTotalMinor(orderId: string, tx: pg.PoolClient): Promise<bigint | null>;
  markPaymentSucceeded(orderId: string, eventId: string, tx: pg.PoolClient): Promise<string | null>;
  markPaymentFailed(orderId: string, eventId: string, tx: pg.PoolClient): Promise<string | null>;
  markWebhookEventProcessed(webhookRowId: string, paymentId: string | null, tx: pg.PoolClient): Promise<void>;
}

export function createPaymentsRepository(): PaymentsRepository {
  return {
    async claimWebhookEvent(input, tx) {
      const res = await tx.query<{ id: string }>(
        `INSERT INTO payment_webhook_events (
           provider, provider_event_id, event_type, payload, processing_status
         )
         VALUES ($1, $2, $3, $4::jsonb, 'RECEIVED')
         ON CONFLICT (provider, provider_event_id) DO NOTHING
         RETURNING id`,
        [input.provider, input.providerEventId, input.eventType, JSON.stringify(input.payload)]
      );
      if (res.rowCount !== 1) {
        return { inserted: false };
      }
      return { inserted: true, id: res.rows[0]!.id };
    },

    async findOrderTotalMinor(orderId, tx) {
      const res = await tx.query<{ total_amount_minor: string }>(
        `SELECT total_amount_minor FROM orders WHERE id = $1 FOR UPDATE`,
        [orderId]
      );
      const row = res.rows[0];
      return row ? BigInt(row.total_amount_minor) : null;
    },

    async markPaymentSucceeded(orderId, eventId, tx) {
      const res = await tx.query<{ id: string }>(
        `UPDATE payments
         SET status = 'SUCCEEDED',
             provider_reference = COALESCE(provider_reference, $2),
             updated_at = now()
         WHERE id = (
           SELECT id FROM payments
           WHERE order_id = $1
           ORDER BY created_at DESC
           LIMIT 1
         )
         RETURNING id`,
        [orderId, eventId]
      );
      return res.rows[0]?.id ?? null;
    },

    async markPaymentFailed(orderId, eventId, tx) {
      const res = await tx.query<{ id: string }>(
        `UPDATE payments
         SET status = 'FAILED',
             provider_reference = COALESCE(provider_reference, $2),
             updated_at = now()
         WHERE id = (
           SELECT id FROM payments
           WHERE order_id = $1 AND status = 'PENDING'
           ORDER BY created_at DESC
           LIMIT 1
         )
         RETURNING id`,
        [orderId, eventId]
      );
      return res.rows[0]?.id ?? null;
    },

    async markWebhookEventProcessed(webhookRowId, paymentId, tx) {
      await tx.query(
        `UPDATE payment_webhook_events
         SET processing_status = 'PROCESSED',
             payment_id = $2,
             processed_at = now()
         WHERE id = $1`,
        [webhookRowId, paymentId]
      );
    },
  };
}
