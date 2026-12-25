import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';

const baseEnv = {
  NODE_ENV: 'test',
  LOG_LEVEL: 'silent',
  DATABASE_URL: 'postgresql://tomato:tomato_dev@localhost:5432/tomato_live_test',
  REDIS_URL: 'redis://localhost:6379/1',
  JWT_SECRET: 'test-secret-that-is-long-enough-1234',
  PAYMENT_WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
  ENABLE_EVAL_HOOKS: 'true',
};

describe('Slice 01 — Environment & Foundation', () => {
  it('parses valid env configuration with expected defaults', () => {
    const env = parseEnv(baseEnv);
    expect(env.PORT).toBe(3000);
    expect(env.ENABLE_EVAL_HOOKS).toBe(true);
    expect(env.OFFER_TIMEOUT_SEC).toBe(30);
    expect(env.RIDER_OFFLINE_SEC).toBe(60);
    expect(env.WEBHOOK_REPLAY_TOLERANCE_SEC).toBe(300);
  });

  it('fails fast when required env vars are missing', () => {
    expect(() => parseEnv({})).toThrow(/Invalid environment configuration/);
  });

  it('serves GET /health with 200 and echoes x-request-id', async () => {
    const env = parseEnv(baseEnv);
    const app = await buildApp({
      env,
      health: {
        checkDb: async () => true,
        checkRedis: async () => true,
        isShuttingDown: () => false,
      },
    });

    const res = await app.inject({
      method: 'GET',
      url: '/health',
      headers: { 'x-request-id': 'req-test-123' },
    });

    expect(res.statusCode).toBe(200);
    expect(res.headers['x-request-id']).toBe('req-test-123');
    expect(res.json()).toEqual({ status: 'ok' });

    await app.close();
  });

  it('returns 200 on /ready when DB and Redis are healthy, 503 when unhealthy', async () => {
    const env = parseEnv(baseEnv);

    const healthyApp = await buildApp({
      env,
      health: {
        checkDb: async () => true,
        checkRedis: async () => true,
        isShuttingDown: () => false,
      },
    });
    const okRes = await healthyApp.inject({ method: 'GET', url: '/ready' });
    expect(okRes.statusCode).toBe(200);
    expect(okRes.json()).toEqual({
      status: 'ready',
      checks: { database: 'ok', redis: 'ok' },
    });
    await healthyApp.close();

    const degradedApp = await buildApp({
      env,
      health: {
        checkDb: async () => true,
        checkRedis: async () => false,
        isShuttingDown: () => false,
      },
    });
    const failRes = await degradedApp.inject({ method: 'GET', url: '/ready' });
    expect(failRes.statusCode).toBe(503);
    expect(failRes.json()).toEqual({
      status: 'not_ready',
      checks: { database: 'ok', redis: 'error' },
    });
    await degradedApp.close();
  });

  it('returns uniform JSON error envelope on unknown routes', async () => {
    const env = parseEnv(baseEnv);
    const app = await buildApp({
      env,
      health: {
        checkDb: async () => true,
        checkRedis: async () => true,
        isShuttingDown: () => false,
      },
    });

    const res = await app.inject({ method: 'GET', url: '/api/does-not-exist' });
    expect(res.statusCode).toBe(404);
    const body = res.json();
    expect(body.error.code).toBe('NOT_FOUND');
    expect(typeof body.error.message).toBe('string');
    expect(body.error.request_id).toBe(res.headers['x-request-id']);

    await app.close();
  });

  it('serves OpenAPI 3 specification at /docs/json', async () => {
    const env = parseEnv(baseEnv);
    const app = await buildApp({
      env,
      health: {
        checkDb: async () => true,
        checkRedis: async () => true,
        isShuttingDown: () => false,
      },
    });

    const res = await app.inject({ method: 'GET', url: '/docs/json' });
    expect(res.statusCode).toBe(200);
    const spec = res.json();
    expect(spec.openapi).toBe('3.0.3');
    expect(spec.info.title).toBe('Tomato Live API');
    expect(spec.paths['/health']).toBeDefined();
    expect(spec.paths['/ready']).toBeDefined();

    await app.close();
  });
});
