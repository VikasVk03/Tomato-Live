import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppEnv } from './config/env.js';
import { buildLoggerOptions } from './infrastructure/logging/logger.js';
import type { AuthRepository } from './modules/auth/auth.repository.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import { registerDispatchRoutes } from './modules/dispatch/dispatch.routes.js';
import type { DispatchService } from './modules/dispatch/dispatch.service.js';
import { registerEvalRoutes } from './modules/evaluation/eval.routes.js';
import type { EvalSeeder } from './modules/evaluation/eval.service.js';
import { registerHealthRoutes, type HealthCheckDeps } from './modules/health/health.routes.js';
import { registerOrderRoutes, type OrdersService } from './modules/orders/orders.routes.js';
import { registerPaymentRoutes } from './modules/payments/payments.routes.js';
import type { PaymentsService } from './modules/payments/payments.service.js';
import { registerRestaurantRoutes } from './modules/restaurants/restaurants.routes.js';
import type { RestaurantsService } from './modules/restaurants/restaurants.service.js';
import { registerRiderRoutes } from './modules/riders/riders.routes.js';
import type { RidersService } from './modules/riders/riders.service.js';
import { registerSupportRoutes } from './modules/support/support.routes.js';
import type { SupportService } from './modules/support/support.service.js';
import type { TrackingPubSub } from './modules/tracking/tracking.pubsub.js';
import { registerTrackingRoutes } from './modules/tracking/tracking.routes.js';
import type { TrackingService } from './modules/tracking/tracking.service.js';
import { registerAuthPlugin } from './plugins/auth.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import { registerRateLimitPlugin } from './plugins/rate-limit.js';
import { registerSwagger } from './plugins/swagger.js';

export interface AppDependencies {
  env: AppEnv;
  health: HealthCheckDeps;
  authRepo?: AuthRepository;
  evalSeeder?: EvalSeeder;
  restaurantsService?: RestaurantsService;
  ordersService?: OrdersService;
  paymentsService?: PaymentsService;
  ridersService?: RidersService;
  dispatchService?: DispatchService;
  tracking?: {
    service: TrackingService;
    pubsub: TrackingPubSub;
  };
  supportService?: SupportService;
}

export async function buildApp(deps: AppDependencies): Promise<FastifyInstance> {
  const app = Fastify({
    logger: buildLoggerOptions(deps.env),
    bodyLimit: 1024 * 1024, // 1 MB cap (API4 protection)
    requestIdHeader: 'x-request-id',
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      if (typeof incoming === 'string' && incoming.trim().length > 0 && incoming.length <= 128) {
        return incoming.trim();
      }
      return `req_${randomUUID()}`;
    },
  });

  app.addHook('onSend', async (request, reply, payload) => {
    reply.header('x-request-id', request.id);
    return payload;
  });

  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Signature', 'X-Request-Id'],
    exposedHeaders: ['x-request-id'],
  });

  await registerSwagger(app);
  registerErrorHandler(app);
  await registerAuthPlugin(app, deps.env);
  await registerRateLimitPlugin(app, deps.env);
  await registerHealthRoutes(app, deps.health);

  if (deps.authRepo) {
    await registerAuthRoutes(app, { repo: deps.authRepo });
  }

  if (deps.restaurantsService) {
    await registerRestaurantRoutes(app, deps.restaurantsService);
  }

  if (deps.ordersService) {
    await registerOrderRoutes(app, deps.ordersService);
  }

  if (deps.paymentsService) {
    await registerPaymentRoutes(app, deps.paymentsService, {
      ...(deps.ordersService ? { ordersService: deps.ordersService } : {}),
      enableDemoPay: deps.env.ENABLE_EVAL_HOOKS || deps.env.NODE_ENV !== 'production',
    });
  }

  if (deps.ridersService) {
    await registerRiderRoutes(app, deps.ridersService);
  }

  if (deps.dispatchService) {
    await registerDispatchRoutes(app, deps.dispatchService);
  }

  if (deps.tracking) {
    await registerTrackingRoutes(app, deps.tracking);
  }

  if (deps.supportService) {
    await registerSupportRoutes(app, deps.supportService);
  }

  // Flag-gated evaluation hook (404 when disabled)
  if (deps.env.ENABLE_EVAL_HOOKS && deps.evalSeeder) {
    await registerEvalRoutes(app, deps.evalSeeder);
  }

  return app;
}
