import type { FastifyInstance } from 'fastify';

export interface HealthCheckDeps {
  checkDb: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
  isShuttingDown: () => boolean;
}

export async function registerHealthRoutes(
  app: FastifyInstance,
  deps: HealthCheckDeps
): Promise<void> {
  app.get(
    '/health',
    {
      schema: {
        tags: ['Health'],
        summary: 'Liveness probe',
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
            },
            required: ['status'],
          },
        },
      },
    },
    async () => ({ status: 'ok' })
  );

  app.get(
    '/ready',
    {
      schema: {
        tags: ['Health'],
        summary: 'Readiness probe (checks PostgreSQL and Redis)',
        response: {
          200: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              checks: {
                type: 'object',
                properties: {
                  database: { type: 'string' },
                  redis: { type: 'string' },
                },
                required: ['database', 'redis'],
              },
            },
            required: ['status', 'checks'],
          },
          503: {
            type: 'object',
            properties: {
              status: { type: 'string' },
              checks: {
                type: 'object',
                properties: {
                  database: { type: 'string' },
                  redis: { type: 'string' },
                },
                required: ['database', 'redis'],
              },
            },
            required: ['status', 'checks'],
          },
        },
      },
    },
    async (_request, reply) => {
      if (deps.isShuttingDown()) {
        return reply.code(503).send({
          status: 'shutting_down',
          checks: { database: 'unknown', redis: 'unknown' },
        });
      }

      const [dbOk, redisOk] = await Promise.all([deps.checkDb(), deps.checkRedis()]);
      const ready = dbOk && redisOk;

      return reply.code(ready ? 200 : 503).send({
        status: ready ? 'ready' : 'not_ready',
        checks: {
          database: dbOk ? 'ok' : 'error',
          redis: redisOk ? 'ok' : 'error',
        },
      });
    }
  );
}
