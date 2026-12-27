import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from '../../plugins/auth.js';
import { BadRequestError } from '../../shared/errors.js';
import type { OrdersService } from '../orders/orders.routes.js';
import type { PaymentWebhookPayload, PaymentsService } from './payments.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

export async function registerPaymentRoutes(
  app: FastifyInstance,
  service: PaymentsService,
  options?: { ordersService?: OrdersService; enableDemoPay?: boolean }
): Promise<void> {
  if (options?.enableDemoPay && options?.ordersService) {
    const ordersService = options.ordersService;
    app.post<{ Params: { id: string }; Body: { method?: 'UPI' | 'CARD' | 'NETBANKING' } }>(
      '/api/orders/:id/pay',
      {
        preHandler: [authenticate, requireRole('customer')],
        schema: {
          tags: ['Payments'],
          summary: 'Demo checkout: signs and processes a real HMAC payment.succeeded webhook',
          security: [{ bearerAuth: [] }],
          params: {
            type: 'object',
            required: ['id'],
            properties: {
              id: { type: 'string', format: 'uuid' },
            },
          },
          body: {
            type: 'object',
            additionalProperties: false,
            properties: {
              method: { type: 'string', enum: ['UPI', 'CARD', 'NETBANKING'], default: 'UPI' },
            },
          },
        },
      },
      async (request, reply) => {
        // Enforces BOLA ownership check so customers can only pay their own orders
        const order = await ordersService.getOrderById(request.user, request.params.id);
        if (order.payment_status === 'SUCCEEDED') {
          return reply.code(200).send({
            order_id: order.id,
            payment_status: 'SUCCEEDED',
            method: request.body?.method ?? 'UPI',
            duplicate: true,
          });
        }
        const result = await service.simulateCustomerPayment({
          orderId: order.id,
          amount: order.total,
          method: request.body?.method ?? 'UPI',
        });
        return reply.code(200).send(result);
      }
    );
  }
  // Encapsulated scope preserves exact wire bytes for HMAC verification
  // without altering JSON parsing on any other route.
  await app.register(async function paymentWebhookScope(instance) {
    instance.addContentTypeParser(
      'application/json',
      { parseAs: 'buffer', bodyLimit: 256 * 1024 },
      (req, body, done) => {
        const rawBuffer = Buffer.isBuffer(body) ? body : Buffer.from(body);
        req.rawBody = rawBuffer;
        try {
          const parsed = JSON.parse(rawBuffer.toString('utf8'));
          done(null, parsed);
        } catch (err) {
          done(
            new BadRequestError('VALIDATION_ERROR', 'Invalid JSON body.'),
            undefined
          );
        }
      }
    );

    instance.post<{ Body: PaymentWebhookPayload }>(
      '/api/payments/webhook',
      {
        schema: {
          tags: ['Payments'],
          summary: 'Receive signed payment webhook events (HMAC-SHA256)',
          security: [{ webhookSignature: [] }],
          headers: {
            type: 'object',
            properties: {
              'x-signature': { type: 'string' },
            },
          },
          body: {
            type: 'object',
            required: ['id', 'type', 'data'],
            properties: {
              id: { type: 'string', minLength: 1, maxLength: 255 },
              type: { type: 'string', minLength: 1, maxLength: 100 },
              data: {
                type: 'object',
                required: ['order_id', 'amount'],
                properties: {
                  order_id: { type: 'string', format: 'uuid' },
                  amount: { type: 'number', minimum: 0 },
                },
              },
            },
          },
          response: {
            200: {
              type: 'object',
              required: ['received', 'duplicate'],
              properties: {
                received: { type: 'boolean' },
                duplicate: { type: 'boolean' },
              },
            },
          },
        },
      },
      async (request, reply) => {
        const signatureHeader =
          typeof request.headers['x-signature'] === 'string'
            ? request.headers['x-signature']
            : undefined;

        const result = await service.handleWebhook({
          rawBody: request.rawBody ?? Buffer.alloc(0),
          signatureHeader,
          payload: request.body,
        });

        return reply.code(200).send(result);
      }
    );
  });
}
