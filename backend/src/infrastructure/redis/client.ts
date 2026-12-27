import { Redis } from 'ioredis';
import type { AppEnv } from '../../config/env.js';

export type RedisClient = Redis;

export function createRedisClient(env: Pick<AppEnv, 'REDIS_URL'>): RedisClient {
  const useTls = env.REDIS_URL.startsWith('rediss://');
  const client = new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    connectTimeout: 5000,
    lazyConnect: true,
    enableReadyCheck: true,
    ...(useTls ? { tls: {} } : {}),
  });
  // Prevent Node from crashing/spamming unhandled 'error' events during reconnects
  client.on('error', () => {});
  return client;
}

export async function pingRedis(
  redis: RedisClient,
  onError?: (err: unknown) => void
): Promise<boolean> {
  try {
    const pong = await redis.ping();
    return pong === 'PONG';
  } catch (err) {
    onError?.(err);
    return false;
  }
}
