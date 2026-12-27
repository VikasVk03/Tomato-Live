import type { DbClient } from '../../infrastructure/database/tx-manager.js';
import type { GeoIndex } from '../../infrastructure/redis/geo-index.js';
import type { Clock } from '../../shared/clock.js';
import { ForbiddenError, NotFoundError } from '../../shared/errors.js';
import type { AuthTokenPayload } from '../auth/auth.types.js';
import type { EtaCalculator, EtaResult } from '../delivery/eta-calculator.js';
import type { OrderStatus } from '../orders/orders.types.js';

export interface TrackingOrderRow {
  orderId: string;
  customerId: string;
  restaurantId: string;
  status: OrderStatus;
  restaurantLat: number;
  restaurantLng: number;
  deliveryLat: number;
  deliveryLng: number;
  assignedRiderId: string | null;
  updatedAt: Date;
}

export interface TrackingSnapshot {
  order_id: string;
  status: OrderStatus;
  rider: {
    id: string;
    lat: number;
    lng: number;
    received_at: string;
  } | null;
  eta: EtaResult | null;
  updated_at: string;
}

export interface TrackingRepository {
  findOrderForTracking(orderId: string, db?: DbClient): Promise<TrackingOrderRow | null>;
}

export function createTrackingRepository(defaultDb: DbClient): TrackingRepository {
  return {
    async findOrderForTracking(orderId, db = defaultDb) {
      const res = await db.query<{
        order_id: string;
        customer_id: string;
        restaurant_id: string;
        status: OrderStatus;
        restaurant_lat: number;
        restaurant_lng: number;
        delivery_lat: number;
        delivery_lng: number;
        assigned_rider_id: string | null;
        updated_at: Date;
      }>(
        `SELECT o.id AS order_id,
                o.customer_id,
                o.restaurant_id,
                o.status,
                r.latitude  AS restaurant_lat,
                r.longitude AS restaurant_lng,
                o.delivery_latitude  AS delivery_lat,
                o.delivery_longitude AS delivery_lng,
                (SELECT da.rider_id FROM delivery_assignments da
                 WHERE da.order_id = o.id AND da.status = 'ACTIVE' LIMIT 1) AS assigned_rider_id,
                o.updated_at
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
        customerId: row.customer_id,
        restaurantId: row.restaurant_id,
        status: row.status,
        restaurantLat: row.restaurant_lat,
        restaurantLng: row.restaurant_lng,
        deliveryLat: row.delivery_lat,
        deliveryLng: row.delivery_lng,
        assignedRiderId: row.assigned_rider_id,
        updatedAt: row.updated_at,
      };
    },
  };
}

export function createTrackingService(deps: {
  repo: TrackingRepository;
  geoIndex: GeoIndex;
  etaCalculator: EtaCalculator;
  clock: Clock;
}) {
  return {
    async getSnapshot(actor: AuthTokenPayload, orderId: string): Promise<TrackingSnapshot> {
      const row = await deps.repo.findOrderForTracking(orderId);
      if (!row) {
        throw new NotFoundError('ORDER_NOT_FOUND', 'Order not found.');
      }

      const allowed =
        actor.role === 'admin' ||
        (actor.role === 'customer' && actor.customer_id === row.customerId) ||
        (actor.role === 'restaurant' && actor.restaurant_id === row.restaurantId) ||
        (actor.role === 'rider' && actor.rider_id === row.assignedRiderId);

      if (!allowed) {
        throw new ForbiddenError('FORBIDDEN', 'You do not have access to track this order.');
      }

      const loc = row.assignedRiderId
        ? await deps.geoIndex.getRiderLocation(row.assignedRiderId)
        : null;

      const etaInput = {
        status: row.status,
        riderLocation: loc ? { lat: loc.lat, lng: loc.lng } : null,
        restaurantLocation: { lat: row.restaurantLat, lng: row.restaurantLng },
        deliveryLocation: { lat: row.deliveryLat, lng: row.deliveryLng },
        now: deps.clock.now(),
      };
      const eta = deps.etaCalculator.calculateAsync
        ? await deps.etaCalculator.calculateAsync(etaInput)
        : deps.etaCalculator.calculate(etaInput);

      return {
        order_id: row.orderId,
        status: row.status,
        rider: loc
          ? {
              id: loc.riderId,
              lat: loc.lat,
              lng: loc.lng,
              received_at: new Date(loc.receivedAtMs).toISOString(),
            }
          : null,
        eta,
        updated_at: row.updatedAt.toISOString(),
      };
    },

    async computeEtaForOrder(orderId: string, riderLocation: { lat: number; lng: number }): Promise<EtaResult | null> {
      const row = await deps.repo.findOrderForTracking(orderId);
      if (!row) return null;
      const etaInput = {
        status: row.status,
        riderLocation,
        restaurantLocation: { lat: row.restaurantLat, lng: row.restaurantLng },
        deliveryLocation: { lat: row.deliveryLat, lng: row.deliveryLng },
        now: deps.clock.now(),
      };
      return deps.etaCalculator.calculateAsync
        ? deps.etaCalculator.calculateAsync(etaInput)
        : deps.etaCalculator.calculate(etaInput);
    },
  };
}

export type TrackingService = ReturnType<typeof createTrackingService>;
