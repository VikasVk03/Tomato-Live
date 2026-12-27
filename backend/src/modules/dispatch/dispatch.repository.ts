import type pg from 'pg';
import { isUniqueViolation } from '../../infrastructure/database/pg-errors.js';
import type { DbClient } from '../../infrastructure/database/tx-manager.js';
import { withTransaction } from '../../infrastructure/database/tx-manager.js';
import type {
  AcceptOfferResult,
  ExpireOfferResult,
  OrderDispatchContext,
  RejectOfferResult,
  ReserveOfferResult,
  RiderActiveRouteSummary,
  RiderOfferDTO,
} from './dispatch.types.js';

export interface DispatchRepository {
  findOrderForDispatch(orderId: string, db?: DbClient): Promise<OrderDispatchContext | null>;
  getSurgeMetrics?(
    offlineSec: number,
    db?: DbClient
  ): Promise<{ pendingReadyOrders: number; onlineRiders: number }>;
  getRiderCandidateStates?(
    riderIds: string[],
    db?: DbClient
  ): Promise<RiderActiveRouteSummary[]>;
  reserveCapacityAndCreateOffer(params: {
    orderId: string;
    riderId: string;
    offerTimeoutSec: number;
    offlineSec: number;
  }): Promise<ReserveOfferResult>;
  listPendingOffersForRider(riderId: string, db?: DbClient): Promise<RiderOfferDTO[]>;
  riderExists(riderId: string, db?: DbClient): Promise<boolean>;
  acceptOfferAtomic(params: { offerId: string; riderId: string }): Promise<AcceptOfferResult>;
  rejectOfferAtomic(params: {
    offerId: string;
    riderId: string;
    excludedRiderIds: string[];
    attempt: number;
  }): Promise<RejectOfferResult>;
  expireOfferAtomic(params: {
    offerId: string;
    excludedRiderIds: string[];
    attempt: number;
    requestId?: string;
  }): Promise<ExpireOfferResult>;
  findOverduePendingOffers(limit: number, db?: DbClient): Promise<
    Array<{ offerId: string; orderId: string; riderId: string }>
  >;
}

export function createDispatchRepository(pool: pg.Pool): DispatchRepository {
  return {
    async findOrderForDispatch(orderId, db = pool) {
      const res = await db.query<{
        order_id: string;
        status: string;
        restaurant_id: string;
        restaurant_lat: number;
        restaurant_lng: number;
        delivery_lat: number;
        delivery_lng: number;
        has_active_assignment: boolean;
        has_pending_offer: boolean;
      }>(
        `SELECT o.id AS order_id,
                o.status,
                o.restaurant_id,
                r.latitude AS restaurant_lat,
                r.longitude AS restaurant_lng,
                o.delivery_latitude AS delivery_lat,
                o.delivery_longitude AS delivery_lng,
                EXISTS (
                  SELECT 1 FROM delivery_assignments da
                  WHERE da.order_id = o.id AND da.status = 'ACTIVE'
                ) AS has_active_assignment,
                EXISTS (
                  SELECT 1 FROM rider_offers ro
                  WHERE ro.order_id = o.id AND ro.status = 'PENDING' AND ro.expires_at > now()
                ) AS has_pending_offer
         FROM orders o
         JOIN restaurants r ON r.id = o.restaurant_id
         WHERE o.id = $1
         LIMIT 1`,
        [orderId]
      );
      const row = res.rows[0];
      if (!row) return null;
      return {
        orderId: row.order_id,
        status: row.status,
        restaurantId: row.restaurant_id,
        restaurantLat: row.restaurant_lat,
        restaurantLng: row.restaurant_lng,
        deliveryLat: row.delivery_lat,
        deliveryLng: row.delivery_lng,
        hasActiveAssignment: row.has_active_assignment,
        hasPendingOffer: row.has_pending_offer,
      };
    },

    async getSurgeMetrics(offlineSec, db = pool) {
      const demandRes = await db.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM orders o
         WHERE o.status = 'READY'
           AND NOT EXISTS (
             SELECT 1 FROM delivery_assignments da
             WHERE da.order_id = o.id AND da.status = 'ACTIVE'
           )`
      );
      const supplyRes = await db.query<{ cnt: number }>(
        `SELECT COUNT(*)::int AS cnt
         FROM riders r
         WHERE r.is_active = TRUE
           AND r.is_online = TRUE
           AND r.last_seen_at IS NOT NULL
           AND r.last_seen_at >= now() - ($1 || ' seconds')::interval`,
        [String(offlineSec)]
      );
      return {
        pendingReadyOrders: demandRes.rows[0]?.cnt ?? 0,
        onlineRiders: supplyRes.rows[0]?.cnt ?? 0,
      };
    },

    async getRiderCandidateStates(riderIds, db = pool) {
      if (riderIds.length === 0) return [];
      const capRes = await db.query<{ id: string; capacity: number; occupied: number }>(
        `SELECT r.id,
                r.capacity,
                COUNT(res.id) FILTER (WHERE res.status IN ('HELD', 'CONSUMED'))::int AS occupied
         FROM riders r
         LEFT JOIN rider_capacity_reservations res ON res.rider_id = r.id
         WHERE r.id = ANY($1::uuid[])
         GROUP BY r.id, r.capacity`,
        [riderIds]
      );

      const routeRes = await db.query<{
        rider_id: string;
        order_id: string;
        pickup_lat: number;
        pickup_lng: number;
        dropoff_lat: number;
        dropoff_lng: number;
      }>(
        `SELECT res.rider_id,
                o.id AS order_id,
                rest.latitude AS pickup_lat,
                rest.longitude AS pickup_lng,
                o.delivery_latitude AS dropoff_lat,
                o.delivery_longitude AS dropoff_lng
         FROM rider_capacity_reservations res
         JOIN orders o ON o.id = res.order_id
         JOIN restaurants rest ON rest.id = o.restaurant_id
         WHERE res.rider_id = ANY($1::uuid[])
           AND res.status IN ('HELD', 'CONSUMED')`,
        [riderIds]
      );

      const routeMap = new Map<string, RiderActiveRouteSummary['activeOrders']>();
      for (const r of routeRes.rows) {
        const list = routeMap.get(r.rider_id) ?? [];
        list.push({
          orderId: r.order_id,
          pickup: { lat: r.pickup_lat, lng: r.pickup_lng },
          dropoff: { lat: r.dropoff_lat, lng: r.dropoff_lng },
        });
        routeMap.set(r.rider_id, list);
      }

      return capRes.rows.map((row) => ({
        riderId: row.id,
        capacity: row.capacity,
        occupied: row.occupied,
        activeOrders: routeMap.get(row.id) ?? [],
      }));
    },

    async reserveCapacityAndCreateOffer({ orderId, riderId, offerTimeoutSec, offlineSec }) {
      try {
        return await withTransaction<ReserveOfferResult>(pool, async (tx) => {
          // Canonical lock order: orders -> riders -> rider_offers -> reservations
          const orderRes = await tx.query<{ status: string }>(
            `SELECT status FROM orders WHERE id = $1 FOR UPDATE`,
            [orderId]
          );
          if (orderRes.rowCount !== 1) return { ok: false, reason: 'ORDER_NOT_FOUND' };
          if (orderRes.rows[0]!.status !== 'READY') return { ok: false, reason: 'ORDER_NOT_READY' };

          const activeAssign = await tx.query(
            `SELECT 1 FROM delivery_assignments WHERE order_id = $1 AND status = 'ACTIVE' LIMIT 1`,
            [orderId]
          );
          if (activeAssign.rowCount === 1) return { ok: false, reason: 'ORDER_ALREADY_ASSIGNED' };

          const pendingOffer = await tx.query(
            `SELECT 1 FROM rider_offers WHERE order_id = $1 AND status = 'PENDING' LIMIT 1`,
            [orderId]
          );
          if (pendingOffer.rowCount === 1) return { ok: false, reason: 'ORDER_HAS_PENDING_OFFER' };

          // Lock rider row to serialize concurrent capacity reservations (INV-02)
          const riderRes = await tx.query<{
            capacity: number;
            is_active: boolean;
            is_online: boolean;
            is_fresh: boolean;
          }>(
            `SELECT capacity,
                    is_active,
                    is_online,
                    (last_seen_at IS NOT NULL AND last_seen_at >= now() - ($2 || ' seconds')::interval) AS is_fresh
             FROM riders
             WHERE id = $1
             FOR UPDATE`,
            [riderId, String(offlineSec)]
          );
          if (riderRes.rowCount !== 1) return { ok: false, reason: 'RIDER_NOT_FOUND' };

          const rider = riderRes.rows[0]!;
          if (!rider.is_active || !rider.is_online || !rider.is_fresh) {
            return { ok: false, reason: 'RIDER_INELIGIBLE' };
          }

          const occupiedRes = await tx.query<{ occupied: number }>(
            `SELECT COUNT(*)::int AS occupied
             FROM rider_capacity_reservations
             WHERE rider_id = $1 AND status IN ('HELD', 'CONSUMED')`,
            [riderId]
          );
          const occupied = occupiedRes.rows[0]?.occupied ?? 0;
          if (occupied >= rider.capacity) {
            return { ok: false, reason: 'RIDER_CAPACITY_FULL' };
          }

          const offerRes = await tx.query<{ id: string; expires_at: Date }>(
            `INSERT INTO rider_offers (order_id, rider_id, status, expires_at)
             VALUES ($1, $2, 'PENDING', now() + ($3 || ' seconds')::interval)
             RETURNING id, expires_at`,
            [orderId, riderId, String(offerTimeoutSec)]
          );
          const offer = offerRes.rows[0]!;

          await tx.query(
            `INSERT INTO rider_capacity_reservations (rider_id, order_id, offer_id, status)
             VALUES ($1, $2, $3, 'HELD')`,
            [riderId, orderId, offer.id]
          );

          return { ok: true, offerId: offer.id, expiresAt: offer.expires_at };
        });
      } catch (err) {
        if (isUniqueViolation(err, 'uq_one_pending_offer_per_order')) {
          return { ok: false, reason: 'ORDER_HAS_PENDING_OFFER' };
        }
        throw err;
      }
    },

    async riderExists(riderId, db = pool) {
      const res = await db.query(`SELECT 1 FROM riders WHERE id = $1 LIMIT 1`, [riderId]);
      return res.rowCount === 1;
    },

    async listPendingOffersForRider(riderId, db = pool) {
      const res = await db.query<{
        offer_id: string;
        order_id: string;
        expires_at: Date;
      }>(
        `SELECT id AS offer_id, order_id, expires_at
         FROM rider_offers
         WHERE rider_id = $1
           AND status = 'PENDING'
           AND expires_at > now()
         ORDER BY created_at ASC`,
        [riderId]
      );
      return res.rows.map((r) => ({
        offer_id: r.offer_id,
        order_id: r.order_id,
        expires_at: r.expires_at.toISOString(),
      }));
    },

    async acceptOfferAtomic({ offerId, riderId }) {
      try {
        return await withTransaction<AcceptOfferResult>(pool, async (tx) => {
          // 1. Read offer to find order_id (locks follow canonical order: orders -> rider_offers -> reservations)
          const peekRes = await tx.query<{
            order_id: string;
            rider_id: string;
          }>(`SELECT order_id, rider_id FROM rider_offers WHERE id = $1`, [offerId]);

          const peek = peekRes.rows[0];
          if (!peek) {
            return { ok: false, code: 'OFFER_NOT_FOUND', message: 'Offer not found.' };
          }
          if (peek.rider_id !== riderId) {
            return { ok: false, code: 'FORBIDDEN', message: 'Offer does not belong to you.' };
          }

          // 2. Lock order row first
          const orderRes = await tx.query<{ status: string }>(
            `SELECT status FROM orders WHERE id = $1 FOR UPDATE`,
            [peek.order_id]
          );
          if (orderRes.rowCount !== 1 || orderRes.rows[0]!.status !== 'READY') {
            return {
              ok: false,
              code: 'INVALID_STATE_TRANSITION',
              message: 'Order is no longer READY for assignment.',
            };
          }

          // 3. Atomic conditional accept against authoritative PostgreSQL clock (INV-03)
          const updOffer = await tx.query<{ id: string }>(
            `UPDATE rider_offers
             SET status = 'ACCEPTED', responded_at = now()
             WHERE id = $1
               AND rider_id = $2
               AND status = 'PENDING'
               AND expires_at > now()
             RETURNING id`,
            [offerId, riderId]
          );

          if (updOffer.rowCount !== 1) {
            const curRes = await tx.query<{ status: string; expired: boolean }>(
              `SELECT status, (expires_at <= now()) AS expired FROM rider_offers WHERE id = $1`,
              [offerId]
            );
            const cur = curRes.rows[0];
            if (cur && (cur.status === 'EXPIRED' || (cur.status === 'PENDING' && cur.expired))) {
              return {
                ok: false,
                code: 'OFFER_EXPIRED',
                message: 'Offer has expired and can no longer be accepted.',
              };
            }
            return {
              ok: false,
              code: 'INVALID_STATE_TRANSITION',
              message: `Offer cannot be accepted in status '${cur?.status ?? 'UNKNOWN'}'.`,
            };
          }

          // 4. Promote HELD reservation -> CONSUMED (same slot stays counted)
          const resUpd = await tx.query<{ id: string }>(
            `UPDATE rider_capacity_reservations
             SET status = 'CONSUMED'
             WHERE offer_id = $1 AND status = 'HELD'
             RETURNING id`,
            [offerId]
          );
          if (resUpd.rowCount !== 1) {
            throw new Error(`Missing HELD reservation for offer ${offerId}`);
          }
          const reservationId = resUpd.rows[0]!.id;

          // 5. Create ACTIVE assignment (partial unique index enforces INV-01)
          const assignRes = await tx.query<{ id: string; assigned_at: Date }>(
            `INSERT INTO delivery_assignments (order_id, rider_id, reservation_id, status)
             VALUES ($1, $2, $3, 'ACTIVE')
             RETURNING id, assigned_at`,
            [peek.order_id, riderId, reservationId]
          );
          const assignment = assignRes.rows[0]!;

          return {
            ok: true,
            assignment: {
              assignment_id: assignment.id,
              order_id: peek.order_id,
              offer_id: offerId,
              rider_id: riderId,
              status: 'ACTIVE',
              assigned_at: assignment.assigned_at.toISOString(),
            },
          };
        });
      } catch (err) {
        if (isUniqueViolation(err, 'uq_one_active_assignment_per_order')) {
          return {
            ok: false,
            code: 'ORDER_ALREADY_ASSIGNED',
            message: 'Order has already been assigned to another rider.',
          };
        }
        throw err;
      }
    },

    async rejectOfferAtomic({ offerId, riderId, excludedRiderIds, attempt }) {
      return withTransaction<RejectOfferResult>(pool, async (tx) => {
        const peekRes = await tx.query<{ order_id: string; rider_id: string }>(
          `SELECT order_id, rider_id FROM rider_offers WHERE id = $1`,
          [offerId]
        );
        const peek = peekRes.rows[0];
        if (!peek) {
          return { ok: false, code: 'OFFER_NOT_FOUND', message: 'Offer not found.' };
        }
        if (peek.rider_id !== riderId) {
          return { ok: false, code: 'FORBIDDEN', message: 'Offer does not belong to you.' };
        }

        await tx.query(`SELECT id FROM orders WHERE id = $1 FOR UPDATE`, [peek.order_id]);

        const upd = await tx.query(
          `UPDATE rider_offers
           SET status = 'REJECTED', responded_at = now()
           WHERE id = $1 AND rider_id = $2 AND status = 'PENDING'`,
          [offerId, riderId]
        );
        if (upd.rowCount !== 1) {
          return {
            ok: false,
            code: 'INVALID_STATE_TRANSITION',
            message: 'Offer is no longer PENDING.',
          };
        }

        await tx.query(
          `UPDATE rider_capacity_reservations
           SET status = 'RELEASED', released_at = now()
           WHERE offer_id = $1 AND status = 'HELD'`,
          [offerId]
        );

        const nextExcluded = Array.from(new Set([...excludedRiderIds, riderId]));
        await tx.query(
          `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
           VALUES ('DispatchRequested', 'order', $1, $2::jsonb)`,
          [
            peek.order_id,
            JSON.stringify({
              order_id: peek.order_id,
              attempt: attempt + 1,
              excluded_rider_ids: nextExcluded,
            }),
          ]
        );

        return { ok: true, offerId, orderId: peek.order_id };
      });
    },

    async expireOfferAtomic({ offerId, excludedRiderIds, attempt, requestId }) {
      return withTransaction<ExpireOfferResult>(pool, async (tx) => {
        const peekRes = await tx.query<{ order_id: string; rider_id: string }>(
          `SELECT order_id, rider_id FROM rider_offers WHERE id = $1`,
          [offerId]
        );
        const peek = peekRes.rows[0];
        if (!peek) return { expired: false };

        await tx.query(`SELECT id FROM orders WHERE id = $1 FOR UPDATE`, [peek.order_id]);

        const upd = await tx.query(
          `UPDATE rider_offers
           SET status = 'EXPIRED', responded_at = now()
           WHERE id = $1
             AND status = 'PENDING'
             AND expires_at <= now()`,
          [offerId]
        );
        if (upd.rowCount !== 1) {
          return { expired: false }; // Already accepted, rejected, or not yet expired
        }

        await tx.query(
          `UPDATE rider_capacity_reservations
           SET status = 'RELEASED', released_at = now()
           WHERE offer_id = $1 AND status = 'HELD'`,
          [offerId]
        );

        const nextExcluded = Array.from(new Set([...excludedRiderIds, peek.rider_id]));
        await tx.query(
          `INSERT INTO outbox_events (event_type, aggregate_type, aggregate_id, payload)
           VALUES ('DispatchRequested', 'order', $1, $2::jsonb)`,
          [
            peek.order_id,
            JSON.stringify({
              order_id: peek.order_id,
              attempt: attempt + 1,
              excluded_rider_ids: nextExcluded,
              ...(requestId ? { request_id: requestId } : {}),
            }),
          ]
        );

        return { expired: true, orderId: peek.order_id, riderId: peek.rider_id };
      });
    },

    async findOverduePendingOffers(limit, db = pool) {
      const res = await db.query<{ offer_id: string; order_id: string; rider_id: string }>(
        `SELECT id AS offer_id, order_id, rider_id
         FROM rider_offers
         WHERE status = 'PENDING' AND expires_at <= now()
         ORDER BY expires_at ASC
         LIMIT $1`,
        [limit]
      );
      return res.rows.map((r) => ({
        offerId: r.offer_id,
        orderId: r.order_id,
        riderId: r.rider_id,
      }));
    },
  };
}
