import 'dotenv/config';
import { z } from 'zod';

const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),

  DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(200).default(10),

  REDIS_URL: z.string().min(1, 'REDIS_URL is required'),

  JWT_SECRET: z.string().min(16, 'JWT_SECRET must be at least 16 characters'),
  JWT_EXPIRES_IN: z.string().min(1).default('24h'),

  PAYMENT_WEBHOOK_SECRET: z.string().min(1, 'PAYMENT_WEBHOOK_SECRET is required'),
  WEBHOOK_REPLAY_TOLERANCE_SEC: z.coerce.number().int().min(1).max(3600).default(300),

  ENABLE_EVAL_HOOKS: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  ENABLE_EMBEDDED_WORKER: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),

  OFFER_TIMEOUT_SEC: z.coerce.number().int().min(1).default(30),
  RIDER_OFFLINE_SEC: z.coerce.number().int().min(1).default(60),
  DISPATCH_INITIAL_RADIUS_KM: z.coerce.number().positive().default(3),
  DISPATCH_MAX_RADIUS_KM: z.coerce.number().positive().default(15),
  AVG_SPEED_KMH: z.coerce.number().positive().default(25),
  OSRM_BASE_URL: z.string().optional().default(''),
  OSRM_TIMEOUT_MS: z.coerce.number().int().min(200).max(15000).default(2500),
  OSRM_CACHE_TTL_SEC: z.coerce.number().int().min(0).max(300).default(20),

  LLM_API_KEY: z.string().optional().default(''),
  LLM_TIMEOUT_MS: z.coerce.number().int().min(500).max(60000).default(10000),

  RATE_LIMIT_ENABLED: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  RATE_LIMIT_MAX_PER_MIN: z.coerce.number().int().min(1).default(1000),
});

export type AppEnv = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): AppEnv {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `  - ${issue.path.join('.')}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${details}`);
  }
  return result.data;
}
