import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from '../../plugins/auth.js';
import type { LocationPingInput, RidersService } from './riders.service.js';

export async function registerRiderRoutes(
  app: FastifyInstance,
  service: RidersService
): Promise<void> {
  app.post<{ Params: { id: string }; Body: LocationPingInput }>(
    '/api/riders/:id/location',
    {
      preHandler: [authenticate, requireRole('rider')],
      schema: {
        tags: ['Riders & Locations'],
        summary: 'Ingest rider GPS ping (stored in Redis GEO with 60s freshness)',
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
          required: ['lat', 'lng'],
          properties: {
            lat: { type: 'number', minimum: -90, maximum: 90 },
            lng: { type: 'number', minimum: -180, maximum: 180 },
            timestamp: { type: 'string' },
            sequence: { type: 'integer', minimum: 0 },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await service.updateLocation(request.user, request.params.id, request.body);
      return reply.code(200).send(result);
    }
  );

  app.patch<{ Params: { id: string }; Body: { is_online: boolean } }>(
    '/api/riders/:id/availability',
    {
      preHandler: [authenticate, requireRole('rider', 'admin')],
      schema: {
        tags: ['Riders & Locations'],
        summary: 'Toggle rider online/offline availability',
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
          required: ['is_online'],
          properties: {
            is_online: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await service.setAvailability(
        request.user,
        request.params.id,
        request.body.is_online
      );
      return reply.code(200).send(result);
    }
  );
}
