import type { FastifyInstance } from 'fastify';
import { authenticate, requireRole } from '../../plugins/auth.js';
import type { CreateOrderInput, OrderStatus } from './orders.types.js';
import type { createOrdersService } from './orders.service.js';

export type OrdersService = ReturnType<typeof createOrdersService>;

export async function registerOrderRoutes(
  app: FastifyInstance,
  service: OrdersService
): Promise<void> {
  app.post<{ Body: CreateOrderInput }>(
    '/api/orders',
    {
      preHandler: [authenticate, requireRole('customer')],
      schema: {
        tags: ['Orders'],
        summary: 'Create an order idempotently (requires Idempotency-Key header)',
        security: [{ bearerAuth: [] }],
        headers: {
          type: 'object',
          properties: {
            'idempotency-key': { type: 'string', minLength: 1, maxLength: 255 },
          },
        },
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['restaurant_id', 'items', 'delivery_location'],
          properties: {
            restaurant_id: { type: 'string', format: 'uuid' },
            items: {
              type: 'array',
              minItems: 1,
              maxItems: 100,
              items: {
                anyOf: [
                  {
                    type: 'object',
                    additionalProperties: false,
                    required: ['menu_item_id', 'quantity'],
                    properties: {
                      menu_item_id: { type: 'string', format: 'uuid' },
                      quantity: { type: 'integer', minimum: 1 },
                    },
                  },
                  {
                    type: 'object',
                    additionalProperties: false,
                    required: ['name', 'quantity', 'unit_price'],
                    properties: {
                      name: { type: 'string', minLength: 1, maxLength: 200 },
                      quantity: { type: 'integer', minimum: 1 },
                      unit_price: { type: 'number', minimum: 0 },
                    },
                  },
                ],
              },
            },
            delivery_location: {
              type: 'object',
              additionalProperties: false,
              required: ['lat', 'lng'],
              properties: {
                lat: { type: 'number', minimum: -90, maximum: 90 },
                lng: { type: 'number', minimum: -180, maximum: 180 },
              },
            },
            delivery_address: { type: 'object' },
          },
        },
      },
    },
    async (request, reply) => {
      const idempotencyKey = request.headers['idempotency-key'];
      const key = typeof idempotencyKey === 'string' ? idempotencyKey : undefined;
      const { order, replayed } = await service.createOrder(request.user, key, request.body);
      return reply.code(replayed ? 200 : 201).send(order);
    }
  );

  app.get(
    '/api/orders',
    {
      preHandler: [authenticate],
      schema: {
        tags: ['Orders'],
        summary: 'List orders scoped to the authenticated user (customer, restaurant, rider, or admin)',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => service.listOrders(request.user)
  );

  app.get<{ Params: { id: string } }>(
    '/api/orders/:id',
    {
      preHandler: [authenticate],
      schema: {
        tags: ['Orders'],
        summary: 'Retrieve order details (owner, assigned rider, or admin)',
        security: [{ bearerAuth: [] }],
        params: {
          type: 'object',
          required: ['id'],
          properties: {
            id: { type: 'string', format: 'uuid' },
          },
        },
      },
    },
    async (request) => service.getOrderById(request.user, request.params.id)
  );

  app.post<{ Params: { id: string }; Body: { status: OrderStatus; reason?: string } }>(
    '/api/orders/:id/status',
    {
      preHandler: [authenticate],
      schema: {
        tags: ['Orders'],
        summary: 'Transition order lifecycle state (READY dispatches asynchronously via outbox)',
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
          required: ['status'],
          properties: {
            status: {
              type: 'string',
              enum: ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'],
            },
            reason: { type: 'string', maxLength: 500 },
          },
        },
      },
    },
    async (request, reply) => {
      const order = await service.transitionStatus(
        request.user,
        request.params.id,
        request.body.status,
        request.body.reason,
        request.id
      );
      return reply.code(200).send(order);
    }
  );
}
