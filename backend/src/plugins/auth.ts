import fastifyJwt from '@fastify/jwt';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { AppEnv } from '../config/env.js';
import type { AuthTokenPayload, Role } from '../modules/auth/auth.types.js';
import { ForbiddenError, UnauthorizedError } from '../shared/errors.js';

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: AuthTokenPayload;
    user: AuthTokenPayload;
  }
}

export async function registerAuthPlugin(
  app: FastifyInstance,
  env: Pick<AppEnv, 'JWT_SECRET' | 'JWT_EXPIRES_IN'>
): Promise<void> {
  await app.register(fastifyJwt, {
    secret: env.JWT_SECRET,
    sign: {
      algorithm: 'HS256',
      expiresIn: env.JWT_EXPIRES_IN,
    },
    verify: {
      algorithms: ['HS256'], // explicitly blocks alg: 'none' and algorithm confusion
    },
  });
}

export async function authenticate(request: FastifyRequest, _reply: FastifyReply): Promise<void> {
  try {
    await request.jwtVerify();
  } catch (err) {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code: unknown }).code)
        : '';
    if (code === 'FST_JWT_AUTHORIZATION_TOKEN_EXPIRED') {
      throw new UnauthorizedError('TOKEN_EXPIRED', 'Authentication token has expired.');
    }
    throw new UnauthorizedError('UNAUTHORIZED', 'Invalid or missing authentication token.');
  }
}

export function requireRole(...allowed: Role[]) {
  return async (request: FastifyRequest, _reply: FastifyReply): Promise<void> => {
    if (!request.user || !allowed.includes(request.user.role)) {
      throw new ForbiddenError('FORBIDDEN', 'Your role is not permitted to access this resource.');
    }
  };
}
