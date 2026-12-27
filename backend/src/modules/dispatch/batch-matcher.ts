const EARTH_RADIUS_KM = 6371;

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface ActiveOrderRoute {
  orderId: string;
  pickup: GeoPoint;
  dropoff: GeoPoint;
}

export interface BatchMatchResult {
  compatible: boolean;
  pairedOrderId?: string;
  pickupDistanceKm?: number;
  dropoffDistanceKm?: number;
}

export const DEFAULT_MAX_BATCH_PICKUP_KM = 2.0;
export const DEFAULT_MAX_BATCH_DROPOFF_KM = 2.5;

export function haversineKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Evaluates whether a new order can be batched onto a rider's existing active route
 * (max 2 orders per route, pickup & dropoff within corridor thresholds).
 */
export function evaluateBatchCompatibility(params: {
  newOrder: { pickup: GeoPoint; dropoff: GeoPoint };
  existingOrders: ActiveOrderRoute[];
  maxPickupKm?: number;
  maxDropoffKm?: number;
}): BatchMatchResult {
  // Only batch 2 orders on one route (skip if rider already carries 2+)
  if (params.existingOrders.length !== 1) {
    return { compatible: false };
  }

  const existing = params.existingOrders[0]!;
  const maxPickup = params.maxPickupKm ?? DEFAULT_MAX_BATCH_PICKUP_KM;
  const maxDropoff = params.maxDropoffKm ?? DEFAULT_MAX_BATCH_DROPOFF_KM;

  const pickupDistanceKm = Number(haversineKm(existing.pickup, params.newOrder.pickup).toFixed(3));
  const dropoffDistanceKm = Number(
    haversineKm(existing.dropoff, params.newOrder.dropoff).toFixed(3)
  );

  if (pickupDistanceKm <= maxPickup && dropoffDistanceKm <= maxDropoff) {
    return {
      compatible: true,
      pairedOrderId: existing.orderId,
      pickupDistanceKm,
      dropoffDistanceKm,
    };
  }

  return { compatible: false, pickupDistanceKm, dropoffDistanceKm };
}
