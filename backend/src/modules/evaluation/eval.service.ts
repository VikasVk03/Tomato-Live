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

        for (let i = 0; i < input.riders; i++) {
          const email = `rider-${batchTag}-${i}@eval.tomato.local`;
          const userRes = await client.query<{ id: string }>(
            `INSERT INTO users (email, password_hash, role, status)
             VALUES ($1, $2, 'rider', 'ACTIVE')
             RETURNING id`,
            [email, sharedPasswordHash]
          );
          const userId = userRes.rows[0]!.id;

          const riderRes = await client.query<{ id: string; capacity: number }>(
            `INSERT INTO riders (user_id, capacity, is_active, is_online)
             VALUES ($1, $2, TRUE, TRUE)
             RETURNING id, capacity`,
            [userId, input.rider_capacity]
          );
          const rider = riderRes.rows[0]!;
          const token = signToken({
            sub: userId,
            role: 'rider',
            rider_id: rider.id,
          });
          riders.push({ id: rider.id, token, capacity: rider.capacity });
        }

        for (let i = 0; i < input.restaurants; i++) {
          const email = `restaurant-${batchTag}-${i}@eval.tomato.local`;
          const userRes = await client.query<{ id: string }>(
            `INSERT INTO users (email, password_hash, role, status)
             VALUES ($1, $2, 'restaurant', 'ACTIVE')
             RETURNING id`,
            [email, sharedPasswordHash]
          );
          const userId = userRes.rows[0]!.id;

          const restRes = await client.query<{ id: string }>(
            `INSERT INTO restaurants (name, is_active, latitude, longitude)
             VALUES ($1, TRUE, $2, $3)
             RETURNING id`,
            [`Eval Restaurant ${batchTag}-${i}`, input.near.lat, input.near.lng]
          );
          const restaurantId = restRes.rows[0]!.id;

          await client.query(
            `INSERT INTO restaurant_memberships (restaurant_id, user_id, member_role)
             VALUES ($1, $2, 'OWNER')`,
            [restaurantId, userId]
          );

          const token = signToken({
            sub: userId,
            role: 'restaurant',
            restaurant_id: restaurantId,
          });
          restaurants.push({ id: restaurantId, token });
        }

        for (let i = 0; i < input.customers; i++) {
          const email = `customer-${batchTag}-${i}@eval.tomato.local`;
          const userRes = await client.query<{ id: string }>(
            `INSERT INTO users (email, password_hash, role, status)
             VALUES ($1, $2, 'customer', 'ACTIVE')
             RETURNING id`,
            [email, sharedPasswordHash]
          );
          const userId = userRes.rows[0]!.id;

          const custRes = await client.query<{ id: string }>(
            `INSERT INTO customers (user_id)
             VALUES ($1)
             RETURNING id`,
            [userId]
          );
          const customerId = custRes.rows[0]!.id;

          const token = signToken({
            sub: userId,
            role: 'customer',
            customer_id: customerId,
          });
          customers.push({ id: customerId, token });
        }

        return { riders, restaurants, customers };
      });
    },
  };
}
