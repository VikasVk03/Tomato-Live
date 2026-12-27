import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parseEnv } from '../../src/config/env.js';
import { createDbPool, type DbPool } from '../../src/infrastructure/database/pool.js';
import { createOutboxRepository } from '../../src/infrastructure/outbox/outbox.repository.js';
import { createRedisClient, type RedisClient } from '../../src/infrastructure/redis/client.js';
import { createRedisGeoIndex } from '../../src/infrastructure/redis/geo-index.js';
import { createDispatchRepository } from '../../src/modules/dispatch/dispatch.repository.js';
import { createDispatchService } from '../../src/modules/dispatch/dispatch.service.js';
import { createEvalSeeder } from '../../src/modules/evaluation/eval.service.js';
import { createOrdersRepository } from '../../src/modules/orders/orders.repository.js';
import { createOrdersService } from '../../src/modules/orders/orders.service.js';
import { createPaymentsRepository } from '../../src/modules/payments/payments.repository.js';
import { createPaymentsService } from '../../src/modules/payments/payments.service.js';
import { computeWebhookSignatureHex } from '../../src/modules/payments/webhook-verifier.js';
import { createRidersRepository } from '../../src/modules/riders/riders.repository.js';
import { createRidersService } from '../../src/modules/riders/riders.service.js';
import { systemClock } from '../../src/shared/clock.js';

/**
 * Concurrency & Race Condition Integration Tests (G1).
 * Runs against REAL PostgreSQL & Redis when RUN_RACE_TESTS=true:
 *   RUN_RACE_TESTS=true npm run test:race
 */
const RUN_RACE = process.env.RUN_RACE_TESTS === 'true';

describe.skipIf(!RUN_RACE)('Slice 10 — Dispatch & Concurrency Race Tests (Real PG + Redis)', () => {
  let pool: DbPool;
  let redis: RedisClient;
  let env: ReturnType<typeof parseEnv>;

  beforeAll(async () => {
    env = parseEnv();
    pool = createDbPool(env);
    redis = createRedisClient(env);
    await redis.connect();
  });

  afterAll(async () => {
    if (redis) await redis.quit().catch(() => {});
    if (pool) await pool.end().catch(() => {});
  });

  async function assertInvariants() {
    const doubleAssign = await pool.query(`
      SELECT order_id, COUNT(*)
      FROM delivery_assignments
      WHERE status = 'ACTIVE'
      GROUP BY order_id
      HAVING COUNT(*) > 1
    `);
    expect(doubleAssign.rowCount).toBe(0);

    const overCapacity = await pool.query(`
      SELECT r.id, r.capacity, COUNT(res.id) AS occupied
      FROM riders r
      JOIN rider_capacity_reservations res ON res.rider_id = r.id
      WHERE res.status IN ('HELD', 'CONSUMED')
      GROUP BY r.id, r.capacity
      HAVING COUNT(res.id) > r.capacity
    `);
    expect(overCapacity.rowCount).toBe(0);

    const multiPending = await pool.query(`
      SELECT order_id, COUNT(*)
      FROM rider_offers
      WHERE status = 'PENDING'
      GROUP BY order_id
      HAVING COUNT(*) > 1
    `);
    expect(multiPending.rowCount).toBe(0);
  }

  async function makeServices() {
    const geoIndex = createRedisGeoIndex(redis);
    const outboxRepo = createOutboxRepository(pool);
    const ordersRepo = createOrdersRepository(pool);
    const paymentsRepo = createPaymentsRepository();
    const ridersRepo = createRidersRepository(pool);
    const dispatchRepo = createDispatchRepository(pool);

    const evalSeeder = createEvalSeeder(pool, () => 'race-test-token');
    const ordersService = createOrdersService({ pool, repo: ordersRepo, outboxRepo });
    const paymentsService = createPaymentsService({
      pool,
      repo: paymentsRepo,
      webhookSecret: env.PAYMENT_WEBHOOK_SECRET,
      replayToleranceSec: env.WEBHOOK_REPLAY_TOLERANCE_SEC,
      clock: systemClock,
    });
    const ridersService = createRidersService({
      repo: ridersRepo,
      geoIndex,
      clock: systemClock,
      offlineSec: env.RIDER_OFFLINE_SEC,
    });
    const dispatchService = createDispatchService({
      repo: dispatchRepo,
      geoIndex,
      offerTimeoutSec: 30,
      offlineSec: 60,
      initialRadiusKm: 3,
      maxRadiusKm: 15,
    });

    return { evalSeeder, ordersService, paymentsService, ridersService, dispatchService, dispatchRepo };
  }

  async function getUserIds(customerId?: string, restaurantId?: string, riderId?: string) {
    let customerUserId = '';
    let restaurantUserId = '';
    let riderUserId = '';
    if (customerId) {
      const r = await pool.query<{ user_id: string }>(`SELECT user_id FROM customers WHERE id = $1`, [customerId]);
      customerUserId = r.rows[0]!.user_id;
    }
    if (restaurantId) {
      const r = await pool.query<{ user_id: string }>(
        `SELECT user_id FROM restaurant_memberships WHERE restaurant_id = $1 LIMIT 1`,
        [restaurantId]
      );
      restaurantUserId = r.rows[0]!.user_id;
    }
    if (riderId) {
      const r = await pool.query<{ user_id: string }>(`SELECT user_id FROM riders WHERE id = $1`, [riderId]);
      riderUserId = r.rows[0]!.user_id;
    }
    return { customerUserId, restaurantUserId, riderUserId };
  }

  async function createReadyOrder(
    services: Awaited<ReturnType<typeof makeServices>>,
    customerId: string,
    restaurantId: string,
    key = randomUUID()
  ) {
    const { customerUserId, restaurantUserId } = await getUserIds(customerId, restaurantId);
    const { order } = await services.ordersService.createOrder(
      { sub: customerUserId, role: 'customer', customer_id: customerId },
      key,
      {
        restaurant_id: restaurantId,
        items: [{ name: 'Biryani', quantity: 1, unit_price: 250 }],
        delivery_location: { lat: 19.245, lng: 72.978 },
      }
    );

    const body = JSON.stringify({
      id: `evt_${randomUUID()}`,
      type: 'payment.succeeded',
      data: { order_id: order.id, amount: order.total },
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = computeWebhookSignatureHex(env.PAYMENT_WEBHOOK_SECRET, ts, body);

    await services.paymentsService.handleWebhook({
      rawBody: body,
      signatureHeader: `t=${ts},v1=${sig}`,
      payload: JSON.parse(body),
    });

    await services.ordersService.transitionStatus(
      { sub: restaurantUserId, role: 'restaurant', restaurant_id: restaurantId },
      order.id,
      'ACCEPTED',
      undefined,
      `req_${randomUUID()}`
    );
    await services.ordersService.transitionStatus(
      { sub: restaurantUserId, role: 'restaurant', restaurant_id: restaurantId },
      order.id,
      'READY',
      undefined,
      `req_${randomUUID()}`
    );
    return order;
  }

  function isolatedCenter() {
    // Unique point far from Mumbai/simulator so Redis GEO never mixes riders across tests
    return {
      lat: Number((22 + Math.random() * 25).toFixed(4)),
      lng: Number((65 + Math.random() * 25).toFixed(4)),
    };
  }

  it('RACE-01: 5 parallel dispatch workers on same READY order create exactly 1 offer', async () => {
    const services = await makeServices();
    const near = isolatedCenter();
    const actors = await services.evalSeeder.seedActors({
      riders: 3,
      restaurants: 1,
      customers: 1,
      near,
      rider_capacity: 2,
    });

    for (const rider of actors.riders) {
      const { riderUserId } = await getUserIds(undefined, undefined, rider.id);
      await services.ridersService.updateLocation(
        { sub: riderUserId, role: 'rider', rider_id: rider.id },
        rider.id,
        near
      );
    }

    const order = await createReadyOrder(services, actors.customers[0]!.id, actors.restaurants[0]!.id);

    const results = await Promise.all(
      Array.from({ length: 5 }, () =>
        services.dispatchService.dispatchOrder({ orderId: order.id, excludedRiderIds: [], attempt: 1 })
      )
    );

    const offered = results.filter((r) => r.status === 'OFFERED');
    expect(offered).toHaveLength(1);
    await assertInvariants();
  }, 30_000);

  it('RACE-02: 10 parallel orders targeting 1 rider (capacity=2) reserve at most 2 slots', async () => {
    const services = await makeServices();
    const near = isolatedCenter();
    const actors = await services.evalSeeder.seedActors({
      riders: 1,
      restaurants: 1,
      customers: 1,
      near,
      rider_capacity: 2,
    });
    const riderId = actors.riders[0]!.id;
    const { riderUserId } = await getUserIds(undefined, undefined, riderId);
    await services.ridersService.updateLocation(
      { sub: riderUserId, role: 'rider', rider_id: riderId },
      riderId,
      near
    );

    const orders = await Promise.all(
      Array.from({ length: 10 }, () =>
        createReadyOrder(services, actors.customers[0]!.id, actors.restaurants[0]!.id)
      )
    );

    const results = await Promise.all(
      orders.map((o) =>
        services.dispatchService.dispatchOrder({ orderId: o.id, excludedRiderIds: [], attempt: 1 })
      )
    );

    const offered = results.filter((r) => r.status === 'OFFERED');
    expect(offered.length).toBeLessThanOrEqual(2);
    const heldRes = await pool.query<{ cnt: number }>(
      `SELECT COUNT(*)::int AS cnt FROM rider_capacity_reservations WHERE rider_id = $1 AND status IN ('HELD', 'CONSUMED')`,
      [riderId]
    );
    expect(heldRes.rows[0]!.cnt).toBeLessThanOrEqual(2);
    await assertInvariants();
  }, 30_000);

  it('RACE-03 & RACE-04: parallel accepts yield 1 winner; expired offer returns 410', async () => {
    const services = await makeServices();
    const near = isolatedCenter();
    const actors = await services.evalSeeder.seedActors({
      riders: 2,
      restaurants: 1,
      customers: 1,
      near,
      rider_capacity: 2,
    });

    for (const rider of actors.riders) {
      const { riderUserId } = await getUserIds(undefined, undefined, rider.id);
      await services.ridersService.updateLocation(
        { sub: riderUserId, role: 'rider', rider_id: rider.id },
        rider.id,
        near
      );
    }

    const order1 = await createReadyOrder(services, actors.customers[0]!.id, actors.restaurants[0]!.id);
    const offer1 = await services.dispatchService.dispatchOrder({
      orderId: order1.id,
      excludedRiderIds: [],
      attempt: 1,
    });
    expect(offer1.status).toBe('OFFERED');

    const { riderUserId: offer1RiderUserId } = await getUserIds(undefined, undefined, offer1.riderId!);
    const acceptResults = await Promise.allSettled(
      Array.from({ length: 5 }, () =>
        services.dispatchService.acceptOffer(
          { sub: offer1RiderUserId, role: 'rider', rider_id: offer1.riderId! },
          offer1.riderId!,
          offer1.offerId!
        )
      )
    );
    const winners = acceptResults.filter((r) => r.status === 'fulfilled');
    expect(winners).toHaveLength(1);

    // RACE-04: Force expiry before timeout worker runs
    const order2 = await createReadyOrder(services, actors.customers[0]!.id, actors.restaurants[0]!.id);
    const offer2 = await services.dispatchService.dispatchOrder({
      orderId: order2.id,
      excludedRiderIds: [],
      attempt: 1,
    });
    await pool.query(
      `UPDATE rider_offers SET created_at = now() - interval '60 seconds', expires_at = now() - interval '1 second' WHERE id = $1`,
      [offer2.offerId]
    );

    const { riderUserId: offer2RiderUserId } = await getUserIds(undefined, undefined, offer2.riderId!);
    await expect(
      services.dispatchService.acceptOffer(
        { sub: offer2RiderUserId, role: 'rider', rider_id: offer2.riderId! },
        offer2.riderId!,
        offer2.offerId!
      )
    ).rejects.toMatchObject({ statusCode: 410, code: 'OFFER_EXPIRED' });

    await assertInvariants();
  }, 30_000);

  it('RACE-06 & RACE-07: concurrent duplicate Idempotency-Key & webhooks produce 1 row each', async () => {
    const services = await makeServices();
    const actors = await services.evalSeeder.seedActors({
      riders: 0,
      restaurants: 1,
      customers: 1,
      near: { lat: 19.2183, lng: 72.9781 },
      rider_capacity: 2,
    });

    const key = `race-key-${randomUUID()}`;
    const { customerUserId } = await getUserIds(actors.customers[0]!.id);
    const orderResults = await Promise.all(
      Array.from({ length: 10 }, () =>
        services.ordersService.createOrder(
          { sub: customerUserId, role: 'customer', customer_id: actors.customers[0]!.id },
          key,
          {
            restaurant_id: actors.restaurants[0]!.id,
            items: [{ name: 'Pizza', quantity: 1, unit_price: 400 }],
            delivery_location: { lat: 19.23, lng: 72.98 },
          }
        )
      )
    );
    const uniqueOrderIds = new Set(orderResults.map((r) => r.order.id));
    expect(uniqueOrderIds.size).toBe(1);

    const orderId = orderResults[0]!.order.id;
    const evtId = `evt_race_${randomUUID()}`;
    const body = JSON.stringify({
      id: evtId,
      type: 'payment.succeeded',
      data: { order_id: orderId, amount: 400 },
    });
    const ts = Math.floor(Date.now() / 1000);
    const sig = computeWebhookSignatureHex(env.PAYMENT_WEBHOOK_SECRET, ts, body);

    const whResults = await Promise.all(
      Array.from({ length: 10 }, () =>
        services.paymentsService.handleWebhook({
          rawBody: body,
          signatureHeader: `t=${ts},v1=${sig}`,
          payload: JSON.parse(body),
        })
      )
    );
    const nonDupes = whResults.filter((r) => !r.duplicate);
    expect(nonDupes).toHaveLength(1);
  }, 30_000);
});
