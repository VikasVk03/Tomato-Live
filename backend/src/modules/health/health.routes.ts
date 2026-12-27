import type { FastifyInstance } from 'fastify';

export interface HealthCheckDeps {
  checkDb: () => Promise<boolean>;
  checkRedis: () => Promise<boolean>;
  isShuttingDown: () => boolean;
}

const FAVICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64">
  <rect width="64" height="64" rx="16" fill="#0f172a"/>
  <circle cx="32" cy="36" r="19" fill="#ef4444"/>
  <ellipse cx="25" cy="29" rx="6" ry="3.5" transform="rotate(-28 25 29)" fill="#fca5a5" opacity="0.55"/>
  <path d="M32 18c-3-6-9-6-11-3 5 1 8 3 11 6 3-3 6-5 11-6-2-3-8-3-11 3z" fill="#22c55e"/>
  <path d="M32 19l-7 3 7 1 7-1z" fill="#16a34a"/>
  <rect x="30.5" y="10" width="3" height="9" rx="1.5" fill="#15803d"/>
  <circle cx="46" cy="46" r="6" fill="#22c55e" stroke="#0f172a" stroke-width="2.5"/>
</svg>`;

export async function registerHealthRoutes(
  app: FastifyInstance,
  deps: HealthCheckDeps
): Promise<void> {
  const sendFavicon = async (_request: unknown, reply: { header: (k: string, v: string) => unknown; type: (v: string) => { send: (b: string) => unknown } }) => {
    reply.header('Cache-Control', 'public, max-age=86400');
    return reply.type('image/svg+xml').send(FAVICON_SVG);
  };

  app.get('/favicon.svg', { schema: { hide: true } }, sendFavicon);
  app.get('/favicon.ico', { schema: { hide: true } }, sendFavicon);

  app.get(
    '/',
    {
      schema: {
        tags: ['Health'],
        summary: 'Welcome & API overview',
      },
    },
    async () => ({
      name: 'Tomato Live API',
      version: '0.1.0',
      description:
        'Single-city food delivery order dispatch & live tracking backend with race-safe BullMQ workers, Redis GEO, SSE tracking, signed HMAC webhooks, and grounded AI support.',
      endpoints: {
        docs: '/docs',
        health: '/health',
        ready: '/ready',
        restaurants: '/api/restaurants',
        surge: '/api/dispatch/surge',
      },
    })
  );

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
