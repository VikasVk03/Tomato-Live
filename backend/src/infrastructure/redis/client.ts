import { Redis } from 'ioredis';
import type { AppEnv } from '../../config/env.js';

export type RedisClient = Redis;

export function createRedisClient(env: Pick<AppEnv, 'REDIS_URL'>): RedisClient {
  return new Redis(env.REDIS_URL, {
    maxRetriesPerRequest: 2,
    connectTimeout: 3000,
    lazyConnect: true,
    enableReadyCheck: true,
  });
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
