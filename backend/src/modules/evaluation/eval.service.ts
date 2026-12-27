import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { withTransaction } from '../../infrastructure/database/tx-manager.js';
import type { AuthTokenPayload } from '../auth/auth.types.js';
import { hashPassword } from '../auth/password.js';

export interface SeedActorsInput {
  riders: number;
  restaurants: number;
  customers: number;
  near: { lat: number; lng: number };
  rider_capacity: number;
}

export interface SeedActorsResult {
  riders: Array<{ id: string; token: string; capacity: number }>;
  restaurants: Array<{ id: string; token: string }>;
  customers: Array<{ id: string; token: string }>;
}

export interface EvalSeeder {
  seedActors(input: SeedActorsInput): Promise<SeedActorsResult>;
}

/**
 * Seeds riders, restaurants, and customers using batched PostgreSQL UNNEST inserts.
 * Reduces ~330 sequential round-trips (for 100R/10Rest/50C) to <= 7 queries total,
 * dramatically lowering latency on remote cloud databases (Prisma Postgres, Neon, Render).
 */
export function createEvalSeeder(
  pool: pg.Pool,
  signToken: (payload: AuthTokenPayload) => string
): EvalSeeder {
  return {
    async seedActors(input: SeedActorsInput): Promise<SeedActorsResult> {
      const batchTag = randomUUID().slice(0, 8);
      const sharedPasswordHash = await hashPassword(`eval-${batchTag}-pass`);

      return withTransaction(pool, async (client) => {
        const riders: SeedActorsResult['riders'] = [];
        const restaurants: SeedActorsResult['restaurants'] = [];
        const customers: SeedActorsResult['customers'] = [];

        // 1. Batch-insert Riders (2 queries instead of 2*N)
        if (input.riders > 0) {
          const emails = Array.from(
            { length: input.riders },
            (_, i) => `rider-${batchTag}-${i}@eval.tomato.local`
          );
          const userRes = await client.query<{ id: string }>(
            `INSERT INTO users (email, password_hash, role, status)
             SELECT e, $2, 'rider', 'ACTIVE'
             FROM UNNEST($1::text[]) AS e
             RETURNING id`,
            [emails, sharedPasswordHash]
          );
          const userIds = userRes.rows.map((r) => r.id);

          const riderRes = await client.query<{ id: string; user_id: string; capacity: number }>(
            `INSERT INTO riders (user_id, capacity, is_active, is_online)
             SELECT u_id, $2, TRUE, TRUE
             FROM UNNEST($1::uuid[]) AS u_id
             RETURNING id, user_id, capacity`,
            [userIds, input.rider_capacity]
          );

          for (const rider of riderRes.rows) {
            riders.push({
              id: rider.id,
              capacity: rider.capacity,
              token: signToken({
                sub: rider.user_id,
                role: 'rider',
                rider_id: rider.id,
              }),
            });
          }
        }

        // 2. Batch-insert Restaurants (3 queries instead of 3*N)
        if (input.restaurants > 0) {
          const emails = Array.from(
            { length: input.restaurants },
            (_, i) => `restaurant-${batchTag}-${i}@eval.tomato.local`
          );
          const names = Array.from(
            { length: input.restaurants },
            (_, i) => `Eval Restaurant ${batchTag}-${i}`
          );

          const userRes = await client.query<{ id: string }>(
            `INSERT INTO users (email, password_hash, role, status)
             SELECT e, $2, 'restaurant', 'ACTIVE'
             FROM UNNEST($1::text[]) AS e
             RETURNING id`,
            [emails, sharedPasswordHash]
          );
          const userIds = userRes.rows.map((r) => r.id);

          const restRes = await client.query<{ id: string }>(
            `INSERT INTO restaurants (name, is_active, latitude, longitude)
             SELECT n, TRUE, $2, $3
             FROM UNNEST($1::text[]) AS n
             RETURNING id`,
            [names, input.near.lat, input.near.lng]
          );
          const restaurantIds = restRes.rows.map((r) => r.id);

          await client.query(
            `INSERT INTO restaurant_memberships (restaurant_id, user_id, member_role)
             SELECT t.restaurant_id, t.user_id, 'OWNER'
             FROM UNNEST($1::uuid[], $2::uuid[]) AS t(restaurant_id, user_id)`,
            [restaurantIds, userIds]
          );

          for (let i = 0; i < restaurantIds.length; i++) {
            restaurants.push({
              id: restaurantIds[i]!,
              token: signToken({
                sub: userIds[i]!,
                role: 'restaurant',
                restaurant_id: restaurantIds[i]!,
              }),
            });
          }
        }

        // 3. Batch-insert Customers (2 queries instead of 2*N)
        if (input.customers > 0) {
          const emails = Array.from(
            { length: input.customers },
            (_, i) => `customer-${batchTag}-${i}@eval.tomato.local`
          );
          const userRes = await client.query<{ id: string }>(
            `INSERT INTO users (email, password_hash, role, status)
             SELECT e, $2, 'customer', 'ACTIVE'
             FROM UNNEST($1::text[]) AS e
             RETURNING id`,
            [emails, sharedPasswordHash]
          );
          const userIds = userRes.rows.map((r) => r.id);

          const custRes = await client.query<{ id: string; user_id: string }>(
            `INSERT INTO customers (user_id)
             SELECT u_id
             FROM UNNEST($1::uuid[]) AS u_id
             RETURNING id, user_id`,
            [userIds]
          );

          for (const cust of custRes.rows) {
            customers.push({
              id: cust.id,
              token: signToken({
                sub: cust.user_id,
                role: 'customer',
                customer_id: cust.id,
              }),
            });
          }
        }

        return { riders, restaurants, customers };
      });
    },
  };
}
