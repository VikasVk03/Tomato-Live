import type { OrderStatus } from '../orders/orders.types.js';

export interface GeoPoint {
  lat: number;
  lng: number;
}

export interface EtaResult {
  estimated_minutes: number;
  distance_km: number;
  updated_at: string;
}

export interface EtaCalculator {
  calculate(params: {
    status: OrderStatus;
    riderLocation: GeoPoint | null;
    restaurantLocation: GeoPoint;
    deliveryLocation: GeoPoint;
    now: Date;
  }): EtaResult | null;
  calculateAsync?(params: {
    status: OrderStatus;
    riderLocation: GeoPoint | null;
    restaurantLocation: GeoPoint;
    deliveryLocation: GeoPoint;
    now: Date;
  }): Promise<EtaResult | null>;
}

const EARTH_RADIUS_KM = 6371;

export function haversineDistanceKm(a: GeoPoint, b: GeoPoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h)));
  return EARTH_RADIUS_KM * c;
}

/**
 * Deterministic Stage 1 baseline ETA strategy (ADR-010).
 * Swappable behind EtaCalculator for future OsrmEtaAdapter.
 */
export function createHaversineEtaCalculator(avgSpeedKmh = 25): EtaCalculator {
  return {
    calculate({ status, riderLocation, restaurantLocation, deliveryLocation, now }) {
      if (status === 'DELIVERED' || status === 'CANCELLED') {
        return {
          estimated_minutes: 0,
          distance_km: 0,
          updated_at: now.toISOString(),
        };
      }

      let distanceKm = 0;
      if (status === 'PICKED_UP') {
        const origin = riderLocation ?? restaurantLocation;
        distanceKm = haversineDistanceKm(origin, deliveryLocation);
      } else {
        const leg1 = riderLocation ? haversineDistanceKm(riderLocation, restaurantLocation) : 0;
        const leg2 = haversineDistanceKm(restaurantLocation, deliveryLocation);
        distanceKm = leg1 + leg2;
      }

      const safeSpeed = avgSpeedKmh > 0 ? avgSpeedKmh : 25;
      const minutes = Math.max(0, Math.ceil((distanceKm / safeSpeed) * 60));

      return {
        estimated_minutes: minutes,
        distance_km: Number(distanceKm.toFixed(2)),
        updated_at: now.toISOString(),
      };
    },
  };
}
