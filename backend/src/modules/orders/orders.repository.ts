import type pg from 'pg';
import type { DbClient } from '../../infrastructure/database/tx-manager.js';
import { computeLineTotalMinor, fromMinorUnits, toMinorUnits } from '../../shared/money.js';
import type {
  CreateOrderInput,
  OrderDTO,
  OrderItemDTO,
  OrderRecord,
  OrderStatus,
  PaymentStatus,
  ResolvedOrderItem,
} from './orders.types.js';

export interface IdempotencyRecord {
  id: string;
  requestHash: string;
  status: 'PROCESSING' | 'COMPLETED';
  responseStatus: number | null;
  responseBody: OrderDTO | null;
}

export interface OrdersRepository {
  restaurantExists(restaurantId: string, db?: DbClient): Promise<boolean>;
  claimIdempotency(
    scope: string,
    key: string,
    requestHash: string,
    tx: pg.PoolClient
  ): Promise<{ inserted: boolean; id: string }>;
  findIdempotency(scope: string, key: string, db?: DbClient): Promise<IdempotencyRecord | null>;
  completeIdempotency(
    id: string,
    resourceId: string,
    responseStatus: number,
    responseBody: OrderDTO,
    tx: pg.PoolClient
  ): Promise<void>;
  insertOrderBundle(
    customerId: string,
    input: CreateOrderInput,
    changedByUserId: string,
    tx: pg.PoolClient,
    resolvedItems?: ResolvedOrderItem[]
  ): Promise<OrderDTO>;
  findByIdForUpdate(orderId: string, tx: pg.PoolClient): Promise<OrderRecord | null>;
  findOrderDTOById(orderId: string, db?: DbClient): Promise<OrderDTO | null>;
  listOrdersForScope(
    scope: { customerId?: string; restaurantId?: string; riderId?: string; limit?: number },
    db?: DbClient
  ): Promise<OrderDTO[]>;
  updateStatusAndLog(
    params: {
      orderId: string;
      fromStatus: OrderStatus;
      toStatus: OrderStatus;
      changedByUserId: string;
      reason?: string;
    },
    tx: pg.PoolClient
  ): Promise<boolean>;
  releaseActiveAssignmentAndReservation(
    orderId: string,
    terminalAssignmentStatus: 'COMPLETED' | 'CANCELLED',
    tx: pg.PoolClient
  ): Promise<void>;
  markOpenOffersCancelled(orderId: string, tx: pg.PoolClient): Promise<void>;
  markPaymentRefundPendingIfPaid(orderId: string, tx: pg.PoolClient): Promise<void>;
}

function mapOrderDto(
  row: {
    id: string;
    customer_id: string;
    restaurant_id: string;
    status: OrderStatus;
    payment_status: PaymentStatus | null;
    total_amount_minor: string;
    currency: string;
    assigned_rider_id: string | null;
    created_at: Date;
    updated_at: Date;
  },
  items: OrderItemDTO[]
): OrderDTO {
  return {
    id: row.id,
    status: row.status,
    payment_status: row.payment_status ?? 'PENDING',
    total: fromMinorUnits(row.total_amount_minor),
    currency: row.currency.trim(),
    customer_id: row.customer_id,
    restaurant_id: row.restaurant_id,
    assigned_rider_id: row.assigned_rider_id,
    items,
    created_at: row.created_at.toISOString(),
    updated_at: row.updated_at.toISOString(),
  };
}

export function createOrdersRepository(defaultDb: DbClient): OrdersRepository {
  return {
    async restaurantExists(restaurantId, db = defaultDb) {
      const res = await db.query<{ id: string }>(
        `SELECT id FROM restaurants WHERE id = $1 AND is_active = TRUE LIMIT 1`,
        [restaurantId]
      );
      return res.rowCount === 1;
    },

    async claimIdempotency(scope, key, requestHash, tx) {
      const insertRes = await tx.query<{ id: string }>(
        `INSERT INTO idempotency_records (scope, idempotency_key, request_hash, status, expires_at)
         VALUES ($1, $2, $3, 'PROCESSING', now() + interval '24 hours')
         ON CONFLICT (scope, idempotency_key) DO NOTHING
         RETURNING id`,
        [scope, key, requestHash]
      );
      if (insertRes.rowCount === 1) {
        return { inserted: true, id: insertRes.rows[0]!.id };
      }
      const existing = await tx.query<{ id: string }>(
        `SELECT id FROM idempotency_records WHERE scope = $1 AND idempotency_key = $2`,
        [scope, key]
      );
      return { inserted: false, id: existing.rows[0]!.id };
    },

    async findIdempotency(scope, key, db = defaultDb) {
      const res = await db.query<{
        id: string;
        request_hash: string;
        status: 'PROCESSING' | 'COMPLETED';
        response_status: number | null;
        response_body: OrderDTO | null;
      }>(
        `SELECT id, request_hash, status, response_status, response_body
         FROM idempotency_records
         WHERE scope = $1 AND idempotency_key = $2
         LIMIT 1`,
        [scope, key]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        id: row.id,
        requestHash: row.request_hash,
        status: row.status,
        responseStatus: row.response_status,
        responseBody: row.response_body,
      };
    },

    async completeIdempotency(id, resourceId, responseStatus, responseBody, tx) {
      await tx.query(
        `UPDATE idempotency_records
         SET status = 'COMPLETED',
             resource_id = $2,
             response_status = $3,
             response_body = $4::jsonb
         WHERE id = $1`,
        [id, resourceId, responseStatus, JSON.stringify(responseBody)]
      );
    },

    async insertOrderBundle(customerId, input, changedByUserId, tx, resolvedItems) {
      let totalMinor = 0n;
      const itemsToInsert: ResolvedOrderItem[] =
        resolvedItems ??
        input.items.map((item) => ({
          name: item.name ?? '',
          quantity: item.quantity,
          unitMinor: toMinorUnits(item.unit_price ?? 0),
        }));
      const computedItems = itemsToInsert.map((item) => {
        const lineMinor = computeLineTotalMinor(item.quantity, item.unitMinor);
        totalMinor += lineMinor;
        return { ...item, lineMinor };
      });

      const orderRes = await tx.query<{
        id: string;
        customer_id: string;
        restaurant_id: string;
        status: OrderStatus;
        total_amount_minor: string;
        currency: string;
        created_at: Date;
        updated_at: Date;
      }>(
        `INSERT INTO orders (
           customer_id, restaurant_id, status, total_amount_minor, currency,
           delivery_latitude, delivery_longitude, delivery_address_snapshot
         )
         VALUES ($1, $2, 'PLACED', $3, 'INR', $4, $5, $6::jsonb)
         RETURNING id, customer_id, restaurant_id, status, total_amount_minor, currency, created_at, updated_at`,
        [
          customerId,
          input.restaurant_id,
          totalMinor.toString(),
          input.delivery_location.lat,
          input.delivery_location.lng,
          JSON.stringify(input.delivery_address ?? {}),
        ]
      );
      const orderRow = orderRes.rows[0]!;

      const itemDtos: OrderItemDTO[] = [];
      for (const item of computedItems) {
        await tx.query(
          `INSERT INTO order_items (order_id, product_ref, product_name, quantity, unit_price_minor, line_total_minor)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            orderRow.id,
            item.productRef ?? null,
            item.name,
            item.quantity,
            item.unitMinor.toString(),
            item.lineMinor.toString(),
          ]
        );
        itemDtos.push({
          ...(item.productRef ? { menu_item_id: item.productRef } : {}),
          name: item.name,
          quantity: item.quantity,
          unit_price: fromMinorUnits(item.unitMinor),
          line_total: fromMinorUnits(item.lineMinor),
        });
      }

      await tx.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by)
         VALUES ($1, NULL, 'PLACED', $2)`,
        [orderRow.id, changedByUserId]
      );

      await tx.query(
        `INSERT INTO payments (order_id, provider, status, amount_minor, currency)
         VALUES ($1, 'mock', 'PENDING', $2, 'INR')`,
        [orderRow.id, totalMinor.toString()]
      );

      return mapOrderDto(
        { ...orderRow, payment_status: 'PENDING', assigned_rider_id: null },
        itemDtos
      );
    },

    async findByIdForUpdate(orderId, tx) {
      const res = await tx.query<{
        id: string;
        customer_id: string;
        restaurant_id: string;
        status: OrderStatus;
        payment_status: PaymentStatus | null;
        total_amount_minor: string;
        currency: string;
        delivery_latitude: number;
        delivery_longitude: number;
        assigned_rider_id: string | null;
        version: number;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT o.id, o.customer_id, o.restaurant_id, o.status,
                o.total_amount_minor, o.currency,
                o.delivery_latitude, o.delivery_longitude,
                o.version, o.created_at, o.updated_at,
                (SELECT p.status FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS payment_status,
                (SELECT da.rider_id FROM delivery_assignments da WHERE da.order_id = o.id AND da.status = 'ACTIVE' LIMIT 1) AS assigned_rider_id
         FROM orders o
         WHERE o.id = $1
         FOR UPDATE OF o`,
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
        totalAmountMinor: BigInt(row.total_amount_minor),
        currency: row.currency.trim(),
        deliveryLatitude: row.delivery_latitude,
        deliveryLongitude: row.delivery_longitude,
        assignedRiderId: row.assigned_rider_id,
        version: row.version,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    },

    async findOrderDTOById(orderId, db = defaultDb) {
      const res = await db.query<{
        id: string;
        customer_id: string;
        restaurant_id: string;
        status: OrderStatus;
        payment_status: PaymentStatus | null;
        total_amount_minor: string;
        currency: string;
        assigned_rider_id: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT o.id, o.customer_id, o.restaurant_id, o.status,
                o.total_amount_minor, o.currency, o.created_at, o.updated_at,
                (SELECT p.status FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS payment_status,
                (SELECT da.rider_id FROM delivery_assignments da WHERE da.order_id = o.id AND da.status = 'ACTIVE' LIMIT 1) AS assigned_rider_id
         FROM orders o
         WHERE o.id = $1
         LIMIT 1`,
        [orderId]
      );
      const row = res.rows[0];
      if (!row) return null;

      const itemsRes = await db.query<{
        product_name: string;
        quantity: number;
        unit_price_minor: string;
        line_total_minor: string;
      }>(
        `SELECT product_name, quantity, unit_price_minor, line_total_minor
         FROM order_items
         WHERE order_id = $1
         ORDER BY created_at ASC`,
        [orderId]
      );

      const items: OrderItemDTO[] = itemsRes.rows.map((i) => ({
        name: i.product_name,
        quantity: i.quantity,
        unit_price: fromMinorUnits(i.unit_price_minor),
        line_total: fromMinorUnits(i.line_total_minor),
      }));

      return mapOrderDto(row, items);
    },

    async listOrdersForScope(scope, db = defaultDb) {
      const conditions: string[] = [];
      const values: unknown[] = [];

      if (scope.customerId) {
        values.push(scope.customerId);
        conditions.push(`o.customer_id = $${values.length}`);
      }
      if (scope.restaurantId) {
        values.push(scope.restaurantId);
        conditions.push(`o.restaurant_id = $${values.length}`);
      }
      if (scope.riderId) {
        values.push(scope.riderId);
        conditions.push(
          `EXISTS (
             SELECT 1 FROM delivery_assignments da
             WHERE da.order_id = o.id AND da.rider_id = $${values.length} AND da.status = 'ACTIVE'
           )`
        );
      }

      const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
      const limit = Math.min(Math.max(scope.limit ?? 50, 1), 100);
      values.push(limit);

      const res = await db.query<{
        id: string;
        customer_id: string;
        restaurant_id: string;
        status: OrderStatus;
        payment_status: PaymentStatus | null;
        total_amount_minor: string;
        currency: string;
        assigned_rider_id: string | null;
        created_at: Date;
        updated_at: Date;
      }>(
        `SELECT o.id, o.customer_id, o.restaurant_id, o.status,
                o.total_amount_minor, o.currency, o.created_at, o.updated_at,
                (SELECT p.status FROM payments p WHERE p.order_id = o.id ORDER BY p.created_at DESC LIMIT 1) AS payment_status,
                (SELECT da.rider_id FROM delivery_assignments da WHERE da.order_id = o.id AND da.status = 'ACTIVE' LIMIT 1) AS assigned_rider_id
         FROM orders o
         ${where}
         ORDER BY o.created_at DESC
         LIMIT $${values.length}`,
        values
      );

      if (res.rows.length === 0) return [];

      const orderIds = res.rows.map((r) => r.id);
      const itemsRes = await db.query<{
        order_id: string;
        product_name: string;
        quantity: number;
        unit_price_minor: string;
        line_total_minor: string;
      }>(
        `SELECT order_id, product_name, quantity, unit_price_minor, line_total_minor
         FROM order_items
         WHERE order_id = ANY($1::uuid[])
         ORDER BY created_at ASC`,
        [orderIds]
      );

      const itemsByOrder = new Map<string, OrderItemDTO[]>();
      for (const i of itemsRes.rows) {
        const list = itemsByOrder.get(i.order_id) ?? [];
        list.push({
          name: i.product_name,
          quantity: i.quantity,
          unit_price: fromMinorUnits(i.unit_price_minor),
          line_total: fromMinorUnits(i.line_total_minor),
        });
        itemsByOrder.set(i.order_id, list);
      }

      return res.rows.map((row) => mapOrderDto(row, itemsByOrder.get(row.id) ?? []));
    },

    async updateStatusAndLog(params, tx) {
      const upd = await tx.query(
        `UPDATE orders
         SET status = $2, version = version + 1, updated_at = now()
         WHERE id = $1 AND status = $3`,
        [params.orderId, params.toStatus, params.fromStatus]
      );
      if (upd.rowCount !== 1) return false;

      await tx.query(
        `INSERT INTO order_status_history (order_id, from_status, to_status, changed_by, reason)
         VALUES ($1, $2, $3, $4, $5)`,
        [params.orderId, params.fromStatus, params.toStatus, params.changedByUserId, params.reason ?? null]
      );
      return true;
    },

    async releaseActiveAssignmentAndReservation(orderId, terminalAssignmentStatus, tx) {
      const timeCol = terminalAssignmentStatus === 'COMPLETED' ? 'completed_at = now(),' : '';
      const res = await tx.query<{ reservation_id: string }>(
        `UPDATE delivery_assignments
         SET status = $2, ${timeCol} assigned_at = assigned_at
         WHERE order_id = $1 AND status = 'ACTIVE'
         RETURNING reservation_id`,
        [orderId, terminalAssignmentStatus]
      );
      for (const row of res.rows) {
        await tx.query(
          `UPDATE rider_capacity_reservations
           SET status = 'RELEASED', released_at = now()
           WHERE id = $1 AND status IN ('HELD', 'CONSUMED')`,
          [row.reservation_id]
        );
      }
    },

    async markOpenOffersCancelled(orderId, tx) {
      const offersRes = await tx.query<{ id: string }>(
        `UPDATE rider_offers
         SET status = 'CANCELLED', responded_at = now()
         WHERE order_id = $1 AND status = 'PENDING'
         RETURNING id`,
        [orderId]
      );
      for (const offer of offersRes.rows) {
        await tx.query(
          `UPDATE rider_capacity_reservations
           SET status = 'RELEASED', released_at = now()
           WHERE offer_id = $1 AND status = 'HELD'`,
          [offer.id]
        );
      }
    },

    async markPaymentRefundPendingIfPaid(orderId, tx) {
      await tx.query(
        `UPDATE payments
         SET status = 'REFUND_PENDING', updated_at = now()
         WHERE order_id = $1 AND status = 'SUCCEEDED'`,
        [orderId]
      );
    },
  };
}
