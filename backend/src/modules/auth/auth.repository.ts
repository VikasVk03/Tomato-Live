import type pg from 'pg';
import { isUniqueViolation } from '../../infrastructure/database/pg-errors.js';
import { withTransaction, type DbClient } from '../../infrastructure/database/tx-manager.js';
import { ConflictError } from '../../shared/errors.js';
import type { Role, UserWithProfiles } from './auth.types.js';

export type SelfRegisterRole = 'customer' | 'rider' | 'restaurant';

export interface CreateAccountInput {
  email: string;
  passwordHash: string;
  role: SelfRegisterRole;
  capacity?: number;
  restaurantName?: string;
  lat?: number;
  lng?: number;
}

interface UserRow {
  id: string;
  email: string | null;
  password_hash: string;
  role: Role;
  status: 'ACTIVE' | 'SUSPENDED' | 'DISABLED';
  customer_id: string | null;
  restaurant_id: string | null;
  rider_id: string | null;
}

export interface AuthRepository {
  findByEmail(email: string, db?: DbClient): Promise<UserWithProfiles | null>;
  createAccount(input: CreateAccountInput): Promise<UserWithProfiles>;
}

function isPgPool(db: pg.Pool | DbClient): db is pg.Pool {
  return 'connect' in db && typeof db.connect === 'function';
}

export function createAuthRepository(defaultDb: pg.Pool | DbClient): AuthRepository {
  return {
    async findByEmail(email: string, db: DbClient = defaultDb): Promise<UserWithProfiles | null> {
      const res = await db.query<UserRow>(
        `SELECT u.id,
                u.email,
                u.password_hash,
                u.role,
                u.status,
                c.id  AS customer_id,
                rm.restaurant_id AS restaurant_id,
                r.id  AS rider_id
         FROM users u
         LEFT JOIN customers c  ON c.user_id = u.id
         LEFT JOIN riders r     ON r.user_id = u.id
         LEFT JOIN LATERAL (
           SELECT restaurant_id
           FROM restaurant_memberships
           WHERE user_id = u.id
           ORDER BY created_at ASC
           LIMIT 1
         ) rm ON TRUE
         WHERE lower(u.email) = lower($1)
         LIMIT 1`,
        [email]
      );

      const row = res.rows[0];
      if (!row) return null;

      return {
        id: row.id,
        email: row.email,
        passwordHash: row.password_hash,
        role: row.role,
        status: row.status,
        ...(row.customer_id ? { customerId: row.customer_id } : {}),
        ...(row.restaurant_id ? { restaurantId: row.restaurant_id } : {}),
        ...(row.rider_id ? { riderId: row.rider_id } : {}),
      };
    },

    async createAccount(input: CreateAccountInput): Promise<UserWithProfiles> {
      const run = async (client: DbClient): Promise<UserWithProfiles> => {
        const userRes = await client.query<{ id: string }>(
          `INSERT INTO users (email, password_hash, role, status)
           VALUES (lower($1), $2, $3, 'ACTIVE')
           RETURNING id`,
          [input.email.trim(), input.passwordHash, input.role]
        );
        const userId = userRes.rows[0]!.id;

        if (input.role === 'customer') {
          const custRes = await client.query<{ id: string }>(
            `INSERT INTO customers (user_id) VALUES ($1) RETURNING id`,
            [userId]
          );
          return {
            id: userId,
            email: input.email.trim().toLowerCase(),
            passwordHash: input.passwordHash,
            role: 'customer',
            status: 'ACTIVE',
            customerId: custRes.rows[0]!.id,
          };
        }

        if (input.role === 'rider') {
          const riderRes = await client.query<{ id: string }>(
            `INSERT INTO riders (user_id, capacity, is_active, is_online)
             VALUES ($1, $2, TRUE, TRUE)
             RETURNING id`,
            [userId, input.capacity ?? 2]
          );
          return {
            id: userId,
            email: input.email.trim().toLowerCase(),
            passwordHash: input.passwordHash,
            role: 'rider',
            status: 'ACTIVE',
            riderId: riderRes.rows[0]!.id,
          };
        }

        const restRes = await client.query<{ id: string }>(
          `INSERT INTO restaurants (name, is_active, latitude, longitude)
           VALUES ($1, TRUE, $2, $3)
           RETURNING id`,
          [input.restaurantName ?? 'My Restaurant', input.lat ?? 19.2183, input.lng ?? 72.9781]
        );
        const restaurantId = restRes.rows[0]!.id;
        await client.query(
          `INSERT INTO restaurant_memberships (restaurant_id, user_id, member_role)
           VALUES ($1, $2, 'OWNER')`,
          [restaurantId, userId]
        );
        return {
          id: userId,
          email: input.email.trim().toLowerCase(),
          passwordHash: input.passwordHash,
          role: 'restaurant',
          status: 'ACTIVE',
          restaurantId,
        };
      };

      try {
        return isPgPool(defaultDb) ? await withTransaction(defaultDb, run) : await run(defaultDb);
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new ConflictError('EMAIL_ALREADY_EXISTS', 'An account with this email already exists.');
        }
        throw err;
      }
    },
  };
}
