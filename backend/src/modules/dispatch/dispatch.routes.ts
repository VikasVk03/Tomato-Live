import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from '../../plugins/auth.js';
import type { DispatchService } from './dispatch.service.js';

export async function registerDispatchRoutes(
  app: FastifyInstance,
  service: DispatchService
): Promise<void> {
  app.get(
    '/api/dispatch/surge',
    {
      schema: {
        tags: ['Dispatch & Offers'],
        summary: 'Current live demand/supply surge multiplier (bonus feature)',
      },
    },
    async () => service.getSurgeSnapshot()
  );

  app.get<{ Params: { id: string } }>(
    '/api/riders/:id/offers',
    {
      preHandler: [authenticate, requireRole('rider', 'admin')],
      schema: {
        tags: ['Dispatch & Offers'],
        summary: 'List active unexpired offers for a rider',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string', format: 'uuid' },
          },
        },
        response: {
          200: {
            type: 'object',
            required: ['offers'],
            properties: {
              offers: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['offer_id', 'order_id', 'expires_at'],
                  properties: {
                    offer_id: { type: 'string' },
                    order_id: { type: 'string' },
                    expires_at: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await service.listOffers(request.user, request.params.id);
      return reply.code(200).send(result);
    }
  );

  app.post<{ Params: { id: string; offerId: string } }>(
    '/api/riders/:id/offers/:offerId/accept',
    {
      preHandler: [authenticate, requireRole('rider')],
      schema: {
        tags: ['Dispatch & Offers'],
        summary: 'Atomically accept a valid unexpired delivery offer',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id', 'offerId'],
          properties: {
            id: { type: 'string', format: 'uuid' },
            offerId: { type: 'string', format: 'uuid' },
          },
        },
      },
    },
    async (request, reply) => {
      const assignment = await service.acceptOffer(
        request.user,
        request.params.id,
        request.params.offerId
      );
      return reply.code(200).send(assignment);
    }
  );

  app.post<{ Params: { id: string; offerId: string } }>(
    '/api/riders/:id/offers/:offerId/reject',
    {
      preHandler: [authenticate, requireRole('rider')],
      schema: {
        tags: ['Dispatch & Offers'],
        summary: 'Reject a pending offer and trigger dispatch to next rider',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id', 'offerId'],
          properties: {
            id: { type: 'string', format: 'uuid' },
            offerId: { type: 'string', format: 'uuid' },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await service.rejectOffer(
        request.user,
        request.params.id,
        request.params.offerId
      );
      return reply.code(200).send(result);
    }
  );
}
