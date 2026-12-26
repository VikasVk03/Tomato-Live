import type { DbClient } from '../../infrastructure/database/tx-manager.js';
import { fromMinorUnits } from '../../shared/money.js';
import type { OrderStatus, PaymentStatus } from '../orders/orders.types.js';

export interface OrderSupportStatus {
  id: string;
  customerId: string;
  restaurantId: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  total: number;
  currency: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface OrderHistoryItem {
  fromStatus: string | null;
  toStatus: string;
  reason: string | null;
  createdAt: Date;
}

export interface DispatchTimeline {
  pendingOffers: number;
  expiredOffers: number;
  rejectedOffers: number;
  acceptedOffers: number;
  hasActiveAssignment: boolean;
  assignedRiderId: string | null;
  assignedAt: Date | null;
  pickedUpAt: Date | null;
}

export interface SupportRepository {
  getOrderStatus(orderId: string, db?: DbClient): Promise<OrderSupportStatus | null>;
  getOrderHistory(orderId: string, db?: DbClient): Promise<OrderHistoryItem[]>;
  getDispatchTimeline(orderId: string, db?: DbClient): Promise<DispatchTimeline>;
}

export function createSupportRepository(defaultDb: DbClient): SupportRepository {
  return {
    async getOrderStatus(orderId, db = defaultDb) {
      const res = await db.query<{
        id: string;
        customer_id: string;
        restaurant_id: string;
        status: OrderStatus;
        payment_status: PaymentStatus | null;
        total_amount_minor: string;
        currency: string;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT o.id, o.customer_id, o.restaurant_id, o.status,
                o.total_amount_minor, o.currency, o.created_at, o.updated_at,
                (SELECT p.status FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS payment_status
         FROM orders o
         WHERE o.id = $1
         LIMIT 1`,
        [orderId]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        customerId: row.customer_id,
        restaurantId: row.restaurant_id,
        status: row.status,
        paymentStatus: row.payment_status ?? 'PENDING',
        total: fromMinorUnits(row.total_amount_minor),
        currency: row.currency.trim(),
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    },

    async getOrderHistory(orderId, db = defaultDb) {
      const res = await db.query<{
        from_status: string | null;
        to_status: string;
        reason: string | null;
        created_at: Date;
      }>(
        `SELECT from_status, to_status, reason, created_at
         FROM order_status_history
         WHERE order_id = $1
         ORDER BY created_at ASC`,
        [orderId]
      );
      return res.rows.map((r) => ({
        fromStatus: r.from_status,
        toStatus: r.to_status,
        reason: r.reason,
        createdAt: r.created_at,
      }));
    },

    async getDispatchTimeline(orderId, db = defaultDb) {
      const offerRes = await db.query<{ status: string; cnt: number }>(
        `SELECT status, COUNT(*)::int AS cnt
         FROM rider_offers
         WHERE order_id = $1
         GROUP BY status`,
        [orderId]
      );

      const counts: Record<string, number> = {};
      for (const row of offerRes.rows) {
        counts[row.status] = row.cnt;
      }

      const assignRes = await db.query<{
        rider_id: string;
        assigned_at: Date;
        picked_up_at: Date | null;
      }>(
        `SELECT rider_id, assigned_at, picked_up_at
         FROM delivery_assignments
         WHERE order_id = $1 AND status = 'ACTIVE'
         LIMIT 1`,
        [orderId]
      );
      const active = assignRes.rows[0];

      return {
        pendingOffers: counts['PENDING'] ?? 0,
        expiredOffers: counts['EXPIRED'] ?? 0,
        rejectedOffers: counts['REJECTED'] ?? 0,
        acceptedOffers: counts['ACCEPTED'] ?? 0,
        hasActiveAssignment: Boolean(active),
        assignedRiderId: active?.rider_id ?? null,
        assignedAt: active?.assigned_at ?? null,
        pickedUpAt: active?.picked_up_at ?? null,
      };
    },
  };
}
