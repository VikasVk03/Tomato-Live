import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from '../../plugins/auth.js';
import type { RestaurantsService } from './restaurants.service.js';
import type { CreateMenuItemInput, UpdateMenuItemInput } from './restaurants.types.js';

export async function registerRestaurantRoutes(
  app: FastifyInstance,
  service: RestaurantsService
): Promise<void> {
  app.get<{ Querystring: { q?: string; limit?: number; offset?: number } }>(
    '/api/restaurants',
    {
      schema: {
        tags: ['Restaurants & Menu'],
        summary: 'Browse and search active restaurants',
        querystring: {
          type: 'object',
          properties: {
            q: { type: 'string', maxLength: 100 },
            limit: { type: 'integer', minimum: 1, maximum: 100, default: 20 },
            offset: { type: 'integer', minimum: 0, default: 0 },
          },
        },
      },
    },
    async (request) =>
      service.listRestaurants({
        ...(request.query.q ? { q: request.query.q } : {}),
        ...(request.query.limit !== undefined ? { limit: request.query.limit } : {}),
        ...(request.query.offset !== undefined ? { offset: request.query.offset } : {}),
      })
  );

  app.get<{
    Params: { id: string };
    Querystring: { category?: string; veg?: boolean; include_unavailable?: boolean };
  }>(
    '/api/restaurants/:id/menu',
    {
      schema: {
        tags: ['Restaurants & Menu'],
        summary: 'Browse a restaurant menu with optional category/veg filters',
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string', format: 'uuid' },
          },
        },
        querystring: {
          type: 'object',
          properties: {
            category: { type: 'string', maxLength: 100 },
            veg: { type: 'boolean' },
            include_unavailable: { type: 'boolean', default: false },
          },
        },
      },
    },
    async (request) =>
      service.getRestaurantMenu(request.params.id, {
        ...(request.query.category ? { category: request.query.category } : {}),
        ...(request.query.veg !== undefined ? { vegOnly: request.query.veg } : {}),
        ...(request.query.include_unavailable !== undefined
          ? { includeUnavailable: request.query.include_unavailable }
          : {}),
      })
  );

  app.post<{ Params: { id: string }; Body: CreateMenuItemInput }>(
    '/api/restaurants/:id/menu',
    {
      preHandler: [authenticate, requireRole('restaurant', 'admin')],
      schema: {
        tags: ['Restaurants & Menu'],
        summary: 'Add a dish to a restaurant menu (owner or admin)',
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
          required: ['name', 'price'],
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 200 },
            description: { type: 'string', maxLength: 1000 },
            category: { type: 'string', minLength: 1, maxLength: 100, default: 'General' },
            price: { type: 'number', minimum: 0 },
            image_url: { type: 'string', maxLength: 500 },
            is_veg: { type: 'boolean', default: true },
            is_available: { type: 'boolean', default: true },
          },
        },
      },
    },
    async (request, reply) => {
      const item = await service.addMenuItem(request.user, request.params.id, request.body);
      return reply.code(201).send(item);
    }
  );

  app.patch<{ Params: { id: string; itemId: string }; Body: UpdateMenuItemInput }>(
    '/api/restaurants/:id/menu/:itemId',
    {
      preHandler: [authenticate, requireRole('restaurant', 'admin')],
      schema: {
        tags: ['Restaurants & Menu'],
        summary: 'Update a menu item price, details, or availability (owner or admin)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id', 'itemId'],
          properties: {
            id: { type: 'string', format: 'uuid' },
            itemId: { type: 'string', format: 'uuid' },
          },
        },
        body: {
          type: 'object',
          additionalProperties: false,
          properties: {
            name: { type: 'string', minLength: 1, maxLength: 200 },
            description: { type: ['string', 'null'], maxLength: 1000 },
            category: { type: 'string', minLength: 1, maxLength: 100 },
            price: { type: 'number', minimum: 0 },
            image_url: { type: ['string', 'null'], maxLength: 500 },
            is_veg: { type: 'boolean' },
            is_available: { type: 'boolean' },
          },
        },
      },
    },
    async (request, reply) => {
      const item = await service.updateMenuItem(
        request.user,
        request.params.id,
        request.params.itemId,
        request.body
      );
      return reply.code(200).send(item);
    }
  );
}
