import type pg from 'pg';
import { withTransaction } from '../../infrastructure/database/tx-manager.js';
import type { Clock } from '../../shared/clock.js';
import { NotFoundError, UnauthorizedError, UnprocessableError } from '../../shared/errors.js';
import { toMinorUnits } from '../../shared/money.js';
import type { PaymentsRepository } from './payments.repository.js';
import { verifyWebhookSignature } from './webhook-verifier.js';

export interface PaymentWebhookPayload {
  id: string;
  type: string;
  data: {
    order_id: string;
    amount: number;
  };
}

export interface PaymentsServiceDeps {
  pool: pg.Pool;
  repo: PaymentsRepository;
  webhookSecret: string;
  replayToleranceSec: number;
  clock: Clock;
}

export interface WebhookHandleResult {
  received: true;
  duplicate: boolean;
}

export function createPaymentsService(deps: PaymentsServiceDeps) {
  return {
    async handleWebhook(params: {
      rawBody: Buffer | string;
      signatureHeader: string | undefined;
      payload: PaymentWebhookPayload;
    }): Promise<WebhookHandleResult> {
      const nowUnixSec = Math.floor(deps.clock.now().getTime() / 1000);
      const verification = verifyWebhookSignature({
        rawBody: params.rawBody,
        signatureHeader: params.signatureHeader,
        secret: deps.webhookSecret,
        nowUnixSec,
        toleranceSec: deps.replayToleranceSec,
      });

      if (!verification.valid) {
        throw new UnauthorizedError(
          'INVALID_WEBHOOK_SIGNATURE',
          `Webhook signature verification failed (${verification.reason}).`
        );
      }

      const { payload } = params;

      return withTransaction(deps.pool, async (tx) => {
        const claim = await deps.repo.claimWebhookEvent(
          {
            provider: 'mock',
            providerEventId: payload.id,
            eventType: payload.type,
            payload,
          },
          tx
        );

        if (!claim.inserted) {
          return { received: true, duplicate: true };
        }

        const orderTotalMinor = await deps.repo.findOrderTotalMinor(payload.data.order_id, tx);
        if (orderTotalMinor === null) {
          throw new NotFoundError('ORDER_NOT_FOUND', 'Order referenced by webhook does not exist.');
        }

        const webhookAmountMinor = toMinorUnits(payload.data.amount);
        if (webhookAmountMinor !== orderTotalMinor) {
          throw new UnprocessableError(
            'PAYMENT_AMOUNT_MISMATCH',
            'Payment amount does not match authoritative order total.'
          );
        }

        let paymentId: string | null = null;
        if (payload.type === 'payment.succeeded') {
          paymentId = await deps.repo.markPaymentSucceeded(payload.data.order_id, payload.id, tx);
        } else if (payload.type === 'payment.failed') {
          paymentId = await deps.repo.markPaymentFailed(payload.data.order_id, payload.id, tx);
        }

        await deps.repo.markWebhookEventProcessed(claim.id!, paymentId, tx);
        return { received: true, duplicate: false };
      });
    },
  };
}

export type PaymentsService = ReturnType<typeof createPaymentsService>;
