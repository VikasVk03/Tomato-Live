import swagger from '@fastify/swagger';
import swaggerUi from '@fastify/swagger-ui';
import type { FastifyInstance } from 'fastify';

export async function registerSwagger(app: FastifyInstance): Promise<void> {
  await app.register(swagger, {
    openapi: {
      openapi: '3.0.3',
      info: {
        title: 'Tomato Live API',
        description: 'Order dispatch and live delivery tracking backend.',
        version: '0.1.0',
      },
      components: {
        securitySchemes: {
          bearerAuth: {
            type: 'http',
            scheme: 'bearer',
            bearerFormat: 'JWT',
          },
          webhookSignature: {
            type: 'apiKey',
            in: 'header',
            name: 'X-Signature',
          },
        },
      },
      tags: [
        { name: 'Health', description: 'Liveness and readiness probes' },
        { name: 'Auth', description: 'Authentication endpoints' },
        { name: 'Orders', description: 'Order creation, retrieval, and lifecycle' },
        { name: 'Riders & Locations', description: 'Rider location pings and availability' },
        { name: 'Dispatch & Offers', description: 'Rider offers and assignment acceptance' },
        { name: 'Payments', description: 'Signed payment webhook ingestion' },
        { name: 'Tracking (SSE)', description: 'Real-time order tracking stream' },
        { name: 'AI Support', description: 'Tool-grounded customer support' },
        { name: 'Evaluation', description: 'Environment-gated evaluation hooks' },
      ],
    },
  });

  await app.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true,
    },
  });
}
