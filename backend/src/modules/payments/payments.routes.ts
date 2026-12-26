import type { FastifyInstance } from 'fastify';
import { BadRequestError } from '../../shared/errors.js';
import type { PaymentWebhookPayload, PaymentsService } from './payments.service.js';

declare module 'fastify' {
  interface FastifyRequest {
    rawBody?: Buffer;
  }
}

export async function registerPaymentRoutes(
  app: FastifyInstance,
  service: PaymentsService
): Promise<void> {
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
