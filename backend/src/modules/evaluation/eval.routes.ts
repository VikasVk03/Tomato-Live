import type { FastifyInstance } from 'fastify';
import type { EvalSeeder, SeedActorsInput } from './eval.service.js';

export async function registerEvalRoutes(
  app: FastifyInstance,
  seeder: EvalSeeder
): Promise<void> {
  app.post<{ Body: Omit<SeedActorsInput, 'rider_capacity'> & { rider_capacity?: number } }>(
    '/api/eval/actors',
    {
      schema: {
        tags: ['Evaluation'],
        summary: 'Seed test riders, restaurants, and customers (env-flag gated)',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['riders', 'restaurants', 'customers', 'near'],
          properties: {
            riders: { type: 'integer', minimum: 0, maximum: 500 },
            restaurants: { type: 'integer', minimum: 0, maximum: 500 },
            customers: { type: 'integer', minimum: 0, maximum: 500 },
            near: {
              type: 'object',
              additionalProperties: false,
              required: ['lat', 'lng'],
              properties: {
                lat: { type: 'number', minimum: -90, maximum: 90 },
                lng: { type: 'number', minimum: -180, maximum: 180 },
              },
            },
            rider_capacity: { type: 'integer', minimum: 1, default: 2 },
          },
        },
        response: {
          201: {
            type: 'object',
            required: ['riders', 'restaurants', 'customers'],
            properties: {
              riders: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'token', 'capacity'],
                  properties: {
                    id: { type: 'string' },
                    token: { type: 'string' },
                    capacity: { type: 'integer' },
                  },
                },
              },
              restaurants: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'token'],
                  properties: {
                    id: { type: 'string' },
                    token: { type: 'string' },
                  },
                },
              },
              customers: {
                type: 'array',
                items: {
                  type: 'object',
                  required: ['id', 'token'],
                  properties: {
                    id: { type: 'string' },
                    token: { type: 'string' },
                  },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await seeder.seedActors({
        riders: request.body.riders,
        restaurants: request.body.restaurants,
        customers: request.body.customers,
        near: request.body.near,
        rider_capacity: request.body.rider_capacity ?? 2,
      });
      return reply.code(201).send(result);
    }
  );
}
