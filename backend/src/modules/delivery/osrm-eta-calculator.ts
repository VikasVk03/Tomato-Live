import {
  createHaversineEtaCalculator,
  type EtaCalculator,
  type EtaResult,
  type GeoPoint,
} from './eta-calculator.js';

export interface OsrmEtaCalculatorOptions {
  baseUrl: string;
  avgSpeedKmh?: number;
  timeoutMs?: number;
  cacheTtlSec?: number;
  fetchImpl?: typeof fetch;
}

interface CacheEntry {
  estimatedMinutes: number;
  distanceKm: number;
  expiresAtMs: number;
}

function roundCoord(v: number): string {
  // ~100m grid quantization so minor GPS jitter reuses the cached route
  return v.toFixed(3);
}

function buildWaypoints(params: {
  status: string;
  riderLocation: GeoPoint | null;
  restaurantLocation: GeoPoint;
  deliveryLocation: GeoPoint;
}): GeoPoint[] {
  if (params.status === 'PICKED_UP') {
    return [params.riderLocation ?? params.restaurantLocation, params.deliveryLocation];
  }
  if (params.riderLocation) {
    return [params.riderLocation, params.restaurantLocation, params.deliveryLocation];
  }
  return [params.restaurantLocation, params.deliveryLocation];
}

/**
 * Road-network ETA adapter backed by OSRM (/route/v1/driving/...),
 * with in-memory TTL caching and automatic fallback to Haversine on error/timeout.
 */
export function createOsrmEtaCalculator(opts: OsrmEtaCalculatorOptions): EtaCalculator {
  const baseUrl = opts.baseUrl.replace(/\/+$/, '');
  const timeoutMs = opts.timeoutMs ?? 2500;
  const cacheTtlMs = (opts.cacheTtlSec ?? 20) * 1000;
  const fetchFn = opts.fetchImpl ?? fetch;
  const fallback = createHaversineEtaCalculator(opts.avgSpeedKmh ?? 25);
  const cache = new Map<string, CacheEntry>();

  return {
    calculate(params) {
      return fallback.calculate(params);
    },

    async calculateAsync(params): Promise<EtaResult | null> {
      if (params.status === 'DELIVERED' || params.status === 'CANCELLED') {
        return {
          estimated_minutes: 0,
          distance_km: 0,
          updated_at: params.now.toISOString(),
        };
      }

      if (!baseUrl) {
        return fallback.calculate(params);
      }

      const waypoints = buildWaypoints(params);
      const cacheKey = waypoints.map((p) => `${roundCoord(p.lng)},${roundCoord(p.lat)}`).join(';');
      const nowMs = params.now.getTime();

      if (cacheTtlMs > 0) {
        const hit = cache.get(cacheKey);
        if (hit && hit.expiresAtMs > nowMs) {
          return {
            estimated_minutes: hit.estimatedMinutes,
            distance_km: hit.distanceKm,
            updated_at: params.now.toISOString(),
          };
        }
      }

      const coordsPath = waypoints.map((p) => `${p.lng},${p.lat}`).join(';');
      const url = `${baseUrl}/route/v1/driving/${coordsPath}?overview=false`;

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const res = await fetchFn(url, { method: 'GET', signal: controller.signal });
        if (!res.ok) {
          return fallback.calculate(params);
        }

        const json = (await res.json()) as {
          code?: string;
          routes?: Array<{ duration?: number; distance?: number }>;
        };
        const route = json.routes?.[0];
        if (
          json.code !== 'Ok' ||
          typeof route?.duration !== 'number' ||
          typeof route?.distance !== 'number'
        ) {
          return fallback.calculate(params);
        }

        const estimatedMinutes = Math.max(0, Math.ceil(route.duration / 60));
        const distanceKm = Number((route.distance / 1000).toFixed(2));

        if (cacheTtlMs > 0) {
          // Keep cache bounded
          if (cache.size > 5000) cache.clear();
          cache.set(cacheKey, {
            estimatedMinutes,
            distanceKm,
            expiresAtMs: nowMs + cacheTtlMs,
          });
        }

        return {
          estimated_minutes: estimatedMinutes,
          distance_km: distanceKm,
          updated_at: params.now.toISOString(),
        };
      } catch {
        // Network error, abort/timeout, or invalid JSON -> graceful Haversine fallback
        return fallback.calculate(params);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
