import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import type { AuthRepository } from '../../src/modules/auth/auth.repository.js';
import { hashPassword, verifyPassword } from '../../src/modules/auth/password.js';
import type { EvalSeeder } from '../../src/modules/evaluation/eval.service.js';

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
    ...overrides,
  });
}

describe('Slice 03 — Auth, JWT, Password Hashing & Eval Hook', () => {
  it('hashes and verifies passwords with scrypt in constant time', async () => {
    const hash = await hashPassword('SuperSecret#123');
    expect(hash.startsWith('scrypt$')).toBe(true);
    expect(await verifyPassword('SuperSecret#123', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword', hash)).toBe(false);
  });

  it('logs in valid user and validates JWT on GET /api/auth/me', async () => {
    const passwordHash = await hashPassword('pass-123');
    const authRepo: AuthRepository = {
      findByEmail: async (email) =>
        email === 'alice@tomato.test'
          ? {
              id: 'user-1',
              email,
              passwordHash,
              role: 'customer',
              status: 'ACTIVE',
              customerId: 'cust-1',
            }
          : null,
      createAccount: async (input) => ({
        id: 'user-new',
        email: input.email,
        passwordHash: input.passwordHash,
        role: input.role,
        status: 'ACTIVE',
        ...(input.role === 'customer' ? { customerId: 'cust-new' } : {}),
        ...(input.role === 'rider' ? { riderId: 'rider-new' } : {}),
        ...(input.role === 'restaurant' ? { restaurantId: 'rest-new' } : {}),
      }),
    };

    const app = await buildApp({ env: makeEnv(), health: baseHealth, authRepo });

    const loginRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'alice@tomato.test', password: 'pass-123' },
    });
    expect(loginRes.statusCode).toBe(200);
    const { token, user } = loginRes.json();
    expect(typeof token).toBe('string');
    expect(user).toEqual({ id: 'user-1', role: 'customer', customer_id: 'cust-1' });

    const meRes = await app.inject({
      method: 'GET',
      url: '/api/auth/me',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(meRes.statusCode).toBe(200);
    expect(meRes.json().user.sub).toBe('user-1');
    expect(meRes.json().user.customer_id).toBe('cust-1');

    const badPassRes = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { email: 'alice@tomato.test', password: 'wrong' },
    });
    expect(badPassRes.statusCode).toBe(401);
    expect(badPassRes.json().error.code).toBe('UNAUTHORIZED');

    const noTokenRes = await app.inject({ method: 'GET', url: '/api/auth/me' });
    expect(noTokenRes.statusCode).toBe(401);
    expect(noTokenRes.json().error.code).toBe('UNAUTHORIZED');

    const regRes = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'bob@tomato.test', password: 'Password#123' },
    });
    expect(regRes.statusCode).toBe(201);
    expect(regRes.json().user).toEqual({ id: 'user-new', role: 'customer', customer_id: 'cust-new' });
    expect(typeof regRes.json().token).toBe('string');

    const adminRegRes = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      payload: { email: 'evil@tomato.test', password: 'Password#123', role: 'admin' },
    });
    expect(adminRegRes.statusCode).toBe(400);

    await app.close();
  });

  it('mounts POST /api/eval/actors only when ENABLE_EVAL_HOOKS=true', async () => {
    const evalSeeder: EvalSeeder = {
      seedActors: async (input) => ({
        riders: Array.from({ length: input.riders }, (_, i) => ({
          id: `r-${i}`,
          token: `tok-r-${i}`,
          capacity: input.rider_capacity,
        })),
        restaurants: Array.from({ length: input.restaurants }, (_, i) => ({
          id: `rest-${i}`,
          token: `tok-rest-${i}`,
        })),
        customers: Array.from({ length: input.customers }, (_, i) => ({
          id: `c-${i}`,
          token: `tok-c-${i}`,
        })),
      }),
    };

    const payload = {
      riders: 2,
      restaurants: 1,
      customers: 1,
      near: { lat: 19.2183, lng: 72.9781 },
      rider_capacity: 2,
    };

    const enabledApp = await buildApp({
      env: makeEnv({ ENABLE_EVAL_HOOKS: 'true' }),
      health: baseHealth,
      evalSeeder,
    });
    const okRes = await enabledApp.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload,
    });
    expect(okRes.statusCode).toBe(201);
    expect(okRes.json().riders).toHaveLength(2);
    expect(okRes.json().riders[0].capacity).toBe(2);
    expect(okRes.json().restaurants).toHaveLength(1);
    expect(okRes.json().customers).toHaveLength(1);
    await enabledApp.close();

    const disabledApp = await buildApp({
      env: makeEnv({ ENABLE_EVAL_HOOKS: 'false' }),
      health: baseHealth,
      evalSeeder,
    });
    const offRes = await disabledApp.inject({
      method: 'POST',
      url: '/api/eval/actors',
      payload,
    });
    expect(offRes.statusCode).toBe(404);
    expect(offRes.json().error.code).toBe('NOT_FOUND');
    await disabledApp.close();
  });
});
