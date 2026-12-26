import type { FastifyInstance } from 'fastify';
import { createAuthRepository, type AuthRepository } from './auth.repository.js';
import { createAuthService, type RegisterInput } from './auth.service.js';
import { authenticate } from '../../plugins/auth.js';

export interface AuthRouteDeps {
  repo?: AuthRepository;
  signToken?: (payload: import('./auth.types.js').AuthTokenPayload) => string;
}

export async function registerAuthRoutes(
  app: FastifyInstance,
  deps: { repo: AuthRepository }
): Promise<void> {
  const service = createAuthService({
    repo: deps.repo,
    signToken: (payload) => app.jwt.sign(payload),
  });

  app.post<{ Body: RegisterInput }>(
    '/api/auth/register',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Register a new customer, rider, or restaurant account and issue JWT',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email' },
            password: { type: 'string', minLength: 8, maxLength: 128 },
            role: { type: 'string', enum: ['customer', 'rider', 'restaurant'], default: 'customer' },
            capacity: { type: 'integer', minimum: 1, default: 2 },
            restaurant_name: { type: 'string', minLength: 1, maxLength: 150 },
            lat: { type: 'number', minimum: -90, maximum: 90 },
            lng: { type: 'number', minimum: -180, maximum: 180 },
          },
        },
        response: {
          201: {
            type: 'object',
            required: ['token', 'user'],
            properties: {
              token: { type: 'string' },
              user: {
                type: 'object',
                required: ['id', 'role'],
                properties: {
                  id: { type: 'string' },
                  role: { type: 'string' },
                  customer_id: { type: 'string' },
                  restaurant_id: { type: 'string' },
                  rider_id: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await service.register(request.body);
      return reply.code(201).send(result);
    }
  );

  app.post<{ Body: { email: string; password: string } }>(
    '/api/auth/login',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Authenticate user and issue JWT',
        body: {
          type: 'object',
          additionalProperties: false,
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email' },
            password: { type: 'string', minLength: 1 },
          },
        },
        response: {
          200: {
            type: 'object',
            required: ['token', 'user'],
            properties: {
              token: { type: 'string' },
              user: {
                type: 'object',
                required: ['id', 'role'],
                properties: {
                  id: { type: 'string' },
                  role: { type: 'string' },
                  customer_id: { type: 'string' },
                  restaurant_id: { type: 'string' },
                  rider_id: { type: 'string' },
                },
              },
            },
          },
        },
      },
    },
    async (request, reply) => {
      const result = await service.login(request.body.email, request.body.password);
      return reply.code(200).send(result);
    }
  );

  app.get(
    '/api/auth/me',
    {
      preHandler: [authenticate],
      schema: {
        tags: ['Auth'],
        summary: 'Inspect current authenticated JWT identity',
        security: [{ bearerAuth: [] }],
      },
    },
    async (request) => ({ user: request.user })
  );
}

export { createAuthRepository };
