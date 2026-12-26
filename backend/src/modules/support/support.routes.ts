import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from '../../plugins/auth.js';
import type { SupportService } from './support.service.js';

export async function registerSupportRoutes(
  app: FastifyInstance,
  service: SupportService
): Promise<void> {
  app.post<{ Body: { order_id: string; question: string } }>(
    '/api/support/ask',
    {
      preHandler: [authenticate, requireRole('customer', 'admin')],
      schema: {
        tags: ['AI Support'],
        summary: 'Ask grounded support questions backed by real order/dispatch tool calls',
        security: [{ bearerAuth: [] }],
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['order_id', 'question'],
          properties: {
            order_id: { type: 'string', format: 'uuid' },
            question: { type: 'string', minLength: 1, maxLength: 1000 },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await service.ask(request.user, request.body.order_id, request.body.question);
      return reply.code(200).send(result);
    }
  );
}
