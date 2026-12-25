import type { DbClient } from '../../infrastructure/database/tx-manager.js';
import type { Role, UserWithProfiles } from './auth.types.js';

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
}

export function createAuthRepository(defaultDb: DbClient): AuthRepository {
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
  };
}
