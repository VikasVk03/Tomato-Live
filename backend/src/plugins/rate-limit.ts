import rateLimit from '@fastify/rate-limit';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { AppEnv } from '../config/env.js';
import { AppError } from '../shared/errors.js';

const ALLOWLIST_PREFIXES = ['/health', '/ready', '/docs', '/api/eval/actors', '/api/payments/webhook'];

function isAllowlisted(url: string): boolean {
  const path = url.split('?')[0] ?? url;
  return ALLOWLIST_PREFIXES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`));
}

function getRouteMax(req: FastifyRequest, defaultMax: number): number {
  const path = (req.url.split('?')[0] ?? req.url).toLowerCase();
  if (path === '/api/support/ask') return 20;
  if (path === '/api/auth/login' || path === '/api/auth/register') return 30;
  return defaultMax;
}

export async function registerRateLimitPlugin(
  app: FastifyInstance,
  env: Pick<AppEnv, 'RATE_LIMIT_ENABLED' | 'RATE_LIMIT_MAX_PER_MIN'>
): Promise<void> {
  if (!env.RATE_LIMIT_ENABLED) return;

  await app.register(rateLimit, {
    global: true,
    timeWindow: '1 minute',
    max: (req) => getRouteMax(req, env.RATE_LIMIT_MAX_PER_MIN),
    allowList: (req) => isAllowlisted(req.url),
    keyGenerator: (req) => {
      // Verify Bearer JWT directly because rate-limit's keyGenerator runs in onRequest,
      // before route-level authenticate populates req.user.
      const auth = req.headers.authorization;
      if (typeof auth === 'string' && auth.startsWith('Bearer ')) {
        try {
          const payload = app.jwt.verify<{ sub?: string }>(auth.slice(7).trim());
          if (payload?.sub) return `user:${payload.sub}`;
        } catch {
          // Invalid or expired token falls back to IP bucket
        }
      }
      return `ip:${req.ip}`;
    },
    addHeaders: {
      'x-ratelimit-limit': true,
      'x-ratelimit-remaining': true,
      'x-ratelimit-reset': true,
      'retry-after': true,
    },
    errorResponseBuilder: (_req, context) =>
      new AppError(
        'RATE_LIMITED',
        `Rate limit exceeded. Retry in ${Math.ceil(context.ttl / 1000)} second(s).`,
        429,
        {
          limit: context.max,
          window_ms: 60_000,
        }
      ),
  });
}
