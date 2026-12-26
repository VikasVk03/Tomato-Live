import type { DbClient } from '../../infrastructure/database/tx-manager.js';

export interface RiderRecord {
  id: string;
  capacity: number;
  isActive: boolean;
  isOnline: boolean;
  lastSeenAt: Date | null;
}

export interface RidersRepository {
  findById(riderId: string, db?: DbClient): Promise<RiderRecord | null>;
  touchLastSeen(riderId: string, seenAt: Date, db?: DbClient): Promise<void>;
  setAvailability(riderId: string, isOnline: boolean, db?: DbClient): Promise<RiderRecord | null>;
  findActiveOrderIds(riderId: string, db?: DbClient): Promise<string[]>;
}

export function createRidersRepository(defaultDb: DbClient): RidersRepository {
  return {
    async findById(riderId, db = defaultDb) {
      const res = await db.query<{
        id: string;
        capacity: number;
        is_active: boolean;
        is_online: boolean;
        last_seen_at: Date | null;
      }>(
        `SELECT id, capacity, is_active, is_online, last_seen_at
         FROM riders
         WHERE id = $1
         LIMIT 1`,
        [riderId]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        capacity: row.capacity,
        isActive: row.is_active,
        isOnline: row.is_online,
        lastSeenAt: row.last_seen_at,
      };
    },

    async touchLastSeen(riderId, seenAt, db = defaultDb) {
      await db.query(
        `UPDATE riders
         SET last_seen_at = GREATEST(COALESCE(last_seen_at, $2), $2),
             updated_at = now()
         WHERE id = $1`,
        [riderId, seenAt.toISOString()]
      );
    },

    async setAvailability(riderId, isOnline, db = defaultDb) {
      const res = await db.query<{
        id: string;
        capacity: number;
        is_active: boolean;
        is_online: boolean;
        last_seen_at: Date | null;
      }>(
        `UPDATE riders
         SET is_online = $2, updated_at = now()
         WHERE id = $1
         RETURNING id, capacity, is_active, is_online, last_seen_at`,
        [riderId, isOnline]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        capacity: row.capacity,
        isActive: row.is_active,
        isOnline: row.is_online,
        lastSeenAt: row.last_seen_at,
      };
    },

    async findActiveOrderIds(riderId, db = defaultDb) {
      const res = await db.query<{ order_id: string }>(
        `SELECT order_id
         FROM delivery_assignments
         WHERE rider_id = $1 AND status = 'ACTIVE'`,
        [riderId]
      );
      return res.rows.map((r) => r.order_id);
    },
  };
}
