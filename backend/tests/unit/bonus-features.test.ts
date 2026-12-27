import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import { evaluateBatchCompatibility } from '../../src/modules/dispatch/batch-matcher.js';
import {
  computeSurgeMultiplier,
  scoreRiderCandidate,
} from '../../src/modules/dispatch/surge-scorer.js';

const baseHealth = {
  checkDb: async () => true,
  checkRedis: async () => true,
  isShuttingDown: () => false,
};

function makeEnv(overrides: Record<string, string> = {}) {
  return parseEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgresql://tomato:tomato_dev@localhost:5432/tomato_live_test',
    REDIS_URL: 'redis://localhost:6379/1',
    JWT_SECRET: 'test-secret-that-is-long-enough-1234',
    PAYMENT_WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
    ENABLE_EVAL_HOOKS: 'true',
    RATE_LIMIT_ENABLED: 'true',
    RATE_LIMIT_MAX_PER_MIN: '2',
    ...overrides,
  });
}

describe('Bonus Features — Rate Limiting, Surge-Aware Assignment & 2-Order Batching', () => {
  it('enforces rate limits with consistent error format and allowlists /health', async () => {
    const app = await buildApp({ env: makeEnv(), health: baseHealth });
    // Register route before first inject starts the Fastify instance
    app.get('/api/test-rl', async () => ({ ok: true }));

    // /health is allowlisted — never rate limited
    for (let i = 0; i < 5; i++) {
      const h = await app.inject({ method: 'GET', url: '/health' });
      expect(h.statusCode).toBe(200);
    }

    expect((await app.inject({ method: 'GET', url: '/api/test-rl' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/test-rl' })).statusCode).toBe(200);
    const blocked = await app.inject({ method: 'GET', url: '/api/test-rl' });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('RATE_LIMITED');
    expect(typeof blocked.json().error.request_id).toBe('string');

    // Different authenticated JWT users on the same IP get independent buckets
    const tokenA = app.jwt.sign({ sub: 'user-a', role: 'rider', rider_id: 'r-a' });
    const tokenB = app.jwt.sign({ sub: 'user-b', role: 'rider', rider_id: 'r-b' });
    expect(
      (await app.inject({ method: 'GET', url: '/api/test-rl', headers: { authorization: `Bearer ${tokenA}` } }))
        .statusCode
    ).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: '/api/test-rl', headers: { authorization: `Bearer ${tokenA}` } }))
        .statusCode
    ).toBe(200);
    expect(
      (await app.inject({ method: 'GET', url: '/api/test-rl', headers: { authorization: `Bearer ${tokenA}` } }))
        .statusCode
    ).toBe(429);
    // User B still has a fresh bucket on the same IP
    expect(
      (await app.inject({ method: 'GET', url: '/api/test-rl', headers: { authorization: `Bearer ${tokenB}` } }))
        .statusCode
    ).toBe(200);

    await app.close();
  });

  it('computes accurate surge multipliers and favors free capacity during surge', () => {
    expect(computeSurgeMultiplier(0, 10)).toMatchObject({ multiplier: 1.0, level: 'NORMAL' });
    expect(computeSurgeMultiplier(9, 10)).toMatchObject({ multiplier: 1.2, level: 'BUSY' });
    expect(computeSurgeMultiplier(18, 10)).toMatchObject({ multiplier: 1.5, level: 'PEAK' });
    expect(computeSurgeMultiplier(30, 10)).toMatchObject({ multiplier: 2.0, level: 'HIGH_SURGE' });

    // Under PEAK surge (1.5x), a rider with 2 free slots beats an equidistant rider with 1 free slot
    const freeRiderScore = scoreRiderCandidate({
      distanceKm: 1.0,
      surgeMultiplier: 1.5,
      remainingCapacity: 2,
      isBatchCompatible: false,
    });
    const busyRiderScore = scoreRiderCandidate({
      distanceKm: 1.0,
      surgeMultiplier: 1.5,
      remainingCapacity: 1,
      isBatchCompatible: false,
    });
    expect(freeRiderScore).toBeLessThan(busyRiderScore);
  });

  it('matches 2 orders on a shared route corridor and rejects distant or full riders', () => {
    const closeMatch = evaluateBatchCompatibility({
      newOrder: {
        pickup: { lat: 19.22, lng: 72.98 },
        dropoff: { lat: 19.245, lng: 72.978 },
      },
      existingOrders: [
        {
          orderId: 'ord-1',
          pickup: { lat: 19.2183, lng: 72.9781 },
          dropoff: { lat: 19.242, lng: 72.976 },
        },
      ],
    });
    expect(closeMatch.compatible).toBe(true);
    expect(closeMatch.pairedOrderId).toBe('ord-1');

    const farMismatch = evaluateBatchCompatibility({
      newOrder: {
        pickup: { lat: 19.0, lng: 72.82 },
        dropoff: { lat: 19.05, lng: 72.83 },
      },
      existingOrders: [
        {
          orderId: 'ord-1',
          pickup: { lat: 19.2183, lng: 72.9781 },
          dropoff: { lat: 19.242, lng: 72.976 },
        },
      ],
    });
    expect(farMismatch.compatible).toBe(false);

    // Already carrying 2 orders → never batch a 3rd
    const alreadyTwo = evaluateBatchCompatibility({
      newOrder: {
        pickup: { lat: 19.2183, lng: 72.9781 },
        dropoff: { lat: 19.242, lng: 72.976 },
      },
      existingOrders: [
        { orderId: 'o1', pickup: { lat: 19.2183, lng: 72.9781 }, dropoff: { lat: 19.242, lng: 72.976 } },
        { orderId: 'o2', pickup: { lat: 19.2183, lng: 72.9781 }, dropoff: { lat: 19.242, lng: 72.976 } },
      ],
    });
    expect(alreadyTwo.compatible).toBe(false);
  });
});
