import type pg from 'pg';
import { describe, expect, it } from 'vitest';
import { buildApp } from '../../src/app.js';
import { parseEnv } from '../../src/config/env.js';
import type { OutboxRepository } from '../../src/infrastructure/outbox/outbox.repository.js';
import type { OrdersRepository } from '../../src/modules/orders/orders.repository.js';
import { createOrdersService } from '../../src/modules/orders/orders.service.js';
import type { RestaurantsRepository } from '../../src/modules/restaurants/restaurants.repository.js';
import { createRestaurantsService } from '../../src/modules/restaurants/restaurants.service.js';
import type { MenuItemDTO, RestaurantDTO } from '../../src/modules/restaurants/restaurants.types.js';
import { fromMinorUnits } from '../../src/shared/money.js';

const REST_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_REST_ID = '22222222-2222-4222-8222-222222222222';
const ITEM_ID = '33333333-3333-4333-8333-333333333333';
const SOLD_OUT_ID = '44444444-4444-4444-8444-444444444444';
const CUST_ID = '55555555-5555-4555-8555-555555555555';

const baseHealth = {
  checkDb: async () => true,
  checkRedis: async () => true,
  isShuttingDown: () => false,
};

function makeEnv() {
  return parseEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATABASE_URL: 'postgresql://tomato:tomato_dev@localhost:5432/tomato_live_test',
    REDIS_URL: 'redis://localhost:6379/1',
    JWT_SECRET: 'test-secret-that-is-long-enough-1234',
    PAYMENT_WEBHOOK_SECRET: 'whsec_aiopen_r2_test',
    ENABLE_EVAL_HOOKS: 'true',
  });
}

function makeFakePool(): pg.Pool {
  const client = {
    query: async () => ({ rows: [], rowCount: 0 }),
    release: () => {},
  } as unknown as pg.PoolClient;
  return { connect: async () => client } as unknown as pg.Pool;
}

describe('Restaurants, Menu & Catalog-Verified Ordering', () => {
  it('supports public restaurant/menu browsing and owner-only menu mutations', async () => {
    const restaurant: RestaurantDTO = {
      id: REST_ID,
      name: 'Spice Hub',
      cuisine: 'North Indian',
      image_url: null,
      is_active: true,
      location: { lat: 19.2183, lng: 72.9781 },
      menu_count: 1,
    };
    const menu: MenuItemDTO[] = [
      {
        id: ITEM_ID,
        restaurant_id: REST_ID,
        name: 'Paneer Tikka',
        description: 'Smoky grilled paneer',
        category: 'Starters',
        price: 299,
        currency: 'INR',
        image_url: null,
        is_veg: true,
        is_available: true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    const restaurantsRepo: RestaurantsRepository = {
      listRestaurants: async () => [restaurant],
      findRestaurantById: async (id) => (id === REST_ID ? restaurant : null),
      listMenuItems: async () => menu,
      findMenuItemsByIds: async () => [],
      createMenuItem: async (rid, input) => ({
        id: SOLD_OUT_ID,
        restaurant_id: rid,
        name: input.name,
        description: input.description ?? null,
        category: input.category ?? 'General',
        price: input.price,
        currency: 'INR',
        image_url: input.image_url ?? null,
        is_veg: input.is_veg ?? true,
        is_available: input.is_available ?? true,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      }),
      updateMenuItem: async (rid, iid, input) => {
        if (rid !== REST_ID || iid !== ITEM_ID) return null;
        return { ...menu[0]!, ...input };
      },
    };

    const app = await buildApp({
      env: makeEnv(),
      health: baseHealth,
      restaurantsService: createRestaurantsService(restaurantsRepo),
    });

    const listRes = await app.inject({ method: 'GET', url: '/api/restaurants?q=Spice' });
    expect(listRes.statusCode).toBe(200);
    expect(listRes.json().restaurants).toHaveLength(1);

    const menuRes = await app.inject({ method: 'GET', url: `/api/restaurants/${REST_ID}/menu` });
    expect(menuRes.statusCode).toBe(200);
    expect(menuRes.json().items[0].name).toBe('Paneer Tikka');

    const ownerToken = app.jwt.sign({ sub: 'u-rest', role: 'restaurant', restaurant_id: REST_ID });
    const otherToken = app.jwt.sign({
      sub: 'u-other',
      role: 'restaurant',
      restaurant_id: OTHER_REST_ID,
    });

    // BOLA check: other restaurant cannot mutate Spice Hub's menu
    const forbiddenRes = await app.inject({
      method: 'POST',
      url: `/api/restaurants/${REST_ID}/menu`,
      headers: { authorization: `Bearer ${otherToken}` },
      payload: { name: 'Hack Dish', price: 1 },
    });
    expect(forbiddenRes.statusCode).toBe(403);

    // Owner creates item
    const createRes = await app.inject({
      method: 'POST',
      url: `/api/restaurants/${REST_ID}/menu`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { name: 'Butter Naan', price: 60, category: 'Breads', is_veg: true },
    });
    expect(createRes.statusCode).toBe(201);
    expect(createRes.json().price).toBe(60);

    // Owner marks item out of stock
    const patchRes = await app.inject({
      method: 'PATCH',
      url: `/api/restaurants/${REST_ID}/menu/${ITEM_ID}`,
      headers: { authorization: `Bearer ${ownerToken}` },
      payload: { is_available: false },
    });
    expect(patchRes.statusCode).toBe(200);
    expect(patchRes.json().is_available).toBe(false);

    await app.close();
  });

  it('uses authoritative menu prices and rejects unavailable items on POST /api/orders', async () => {
    const restaurantsRepo: Pick<RestaurantsRepository, 'findMenuItemsByIds'> = {
      findMenuItemsByIds: async (_rid, ids) =>
        [
          {
            id: ITEM_ID,
            restaurantId: REST_ID,
            name: 'Paneer Tikka',
            priceMinor: 29900n, // ₹299.00
            currency: 'INR',
            isAvailable: true,
          },
          {
            id: SOLD_OUT_ID,
            restaurantId: REST_ID,
            name: 'Sold Out Biryani',
            priceMinor: 35000n,
            currency: 'INR',
            isAvailable: false,
          },
        ].filter((m) => ids.includes(m.id)),
    };

    const ordersRepo: OrdersRepository = {
      restaurantExists: async () => true,
      claimIdempotency: async () => ({ inserted: true, id: 'idem-1' }),
      findIdempotency: async () => null,
      completeIdempotency: async () => {},
      insertOrderBundle: async (_cid, input, _uid, _tx, resolved) => {
        const items = (resolved ?? []).map((it) => ({
          ...(it.productRef ? { menu_item_id: it.productRef } : {}),
          name: it.name,
          quantity: it.quantity,
          unit_price: fromMinorUnits(it.unitMinor),
          line_total: fromMinorUnits(it.unitMinor * BigInt(it.quantity)),
        }));
        const total = items.reduce((sum, i) => sum + i.line_total, 0);
        return {
          id: 'order-cat-1',
          status: 'PLACED',
          payment_status: 'PENDING',
          total,
          currency: 'INR',
          customer_id: CUST_ID,
          restaurant_id: input.restaurant_id,
          items,
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
      },
      findByIdForUpdate: async () => null,
      findOrderDTOById: async () => null,
      listOrdersForScope: async () => [],
      updateStatusAndLog: async () => false,
      releaseActiveAssignmentAndReservation: async () => {},
      markOpenOffersCancelled: async () => {},
      markPaymentRefundPendingIfPaid: async () => {},
    };

    const outboxRepo = {} as OutboxRepository;
    const ordersService = createOrdersService({
      pool: makeFakePool(),
      repo: ordersRepo,
      outboxRepo,
      restaurantsRepo,
    });

    const app = await buildApp({ env: makeEnv(), health: baseHealth, ordersService });
    const custToken = app.jwt.sign({ sub: 'u-cust', role: 'customer', customer_id: CUST_ID });

    const okRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${custToken}`,
        'idempotency-key': 'cat-order-1',
      },
      payload: {
        restaurant_id: REST_ID,
        items: [{ menu_item_id: ITEM_ID, quantity: 2 }],
        delivery_location: { lat: 19.245, lng: 72.978 },
      },
    });
    expect(okRes.statusCode).toBe(201);
    expect(okRes.json().total).toBe(598);
    expect(okRes.json().items[0].name).toBe('Paneer Tikka');

    const soldOutRes = await app.inject({
      method: 'POST',
      url: '/api/orders',
      headers: {
        authorization: `Bearer ${custToken}`,
        'idempotency-key': 'cat-order-2',
      },
      payload: {
        restaurant_id: REST_ID,
        items: [{ menu_item_id: SOLD_OUT_ID, quantity: 1 }],
        delivery_location: { lat: 19.245, lng: 72.978 },
      },
    });
    expect(soldOutRes.statusCode).toBe(409);
    expect(soldOutRes.json().error.code).toBe('ITEM_UNAVAILABLE');

    await app.close();
  });
});
