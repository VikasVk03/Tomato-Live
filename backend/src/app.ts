import { randomUUID } from 'node:crypto';
import Fastify, { type FastifyInstance } from 'fastify';
import type { AppEnv } from './config/env.js';
import { buildLoggerOptions } from './infrastructure/logging/logger.js';
import type { AuthRepository } from './modules/auth/auth.repository.js';
import { registerAuthRoutes } from './modules/auth/auth.routes.js';
import { registerEvalRoutes } from './modules/evaluation/eval.routes.js';
import type { EvalSeeder } from './modules/evaluation/eval.service.js';
import { registerHealthRoutes, type HealthCheckDeps } from './modules/health/health.routes.js';
import { registerAuthPlugin } from './plugins/auth.js';
import { registerErrorHandler } from './plugins/error-handler.js';
import { registerSwagger } from './plugins/swagger.js';

export interface AppDependencies {
  env: AppEnv;
  health: HealthCheckDeps;
  authRepo?: AuthRepository;
  evalSeeder?: EvalSeeder;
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

  await registerSwagger(app);
  registerErrorHandler(app);
  await registerAuthPlugin(app, deps.env);
  await registerHealthRoutes(app, deps.health);

  if (deps.authRepo) {
    await registerAuthRoutes(app, { repo: deps.authRepo });
  }

  // Flag-gated evaluation hook (404 when disabled)
  if (deps.env.ENABLE_EVAL_HOOKS && deps.evalSeeder) {
    await registerEvalRoutes(app, deps.evalSeeder);
  }

  return app;
}
