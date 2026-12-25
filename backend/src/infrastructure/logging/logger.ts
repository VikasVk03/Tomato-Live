import type { FastifyServerOptions } from 'fastify';
import type { AppEnv } from '../../config/env.js';

export function buildLoggerOptions(env: Pick<AppEnv, 'LOG_LEVEL'>): FastifyServerOptions['logger'] {
  return {
    level: env.LOG_LEVEL,
    base: { service: 'tomato-live-api' },
    redact: {
      paths: [
        'req.headers.authorization',
        'req.headers["x-signature"]',
        '*.password',
        '*.password_hash',
        '*.token',
        '*.apiKey',
        '*.secret',
      ],
      censor: '[REDACTED]',
    },
  };
}
