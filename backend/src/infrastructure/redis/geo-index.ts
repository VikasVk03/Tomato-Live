import type { RedisClient } from './client.js';

export const RIDERS_GEO_KEY = 'riders:geo:active';
export const riderLocationKey = (riderId: string) => `rider:location:${riderId}`;
export const riderLastSeenKey = (riderId: string) => `rider:last_seen:${riderId}`;

export interface StoredRiderLocation {
  riderId: string;
  lat: number;
  lng: number;
  receivedAtMs: number;
  clientTsMs: number | null;
  sequence: number | null;
}

export interface UpdateLocationInput {
  riderId: string;
  lat: number;
  lng: number;
  receivedAtMs: number;
  clientTsMs?: number | null;
  sequence?: number | null;
  offlineTtlSec: number;
}

export interface NearbyRiderCandidate {
  riderId: string;
  distanceKm: number;
}

export interface GeoIndex {
  updateRiderLocation(input: UpdateLocationInput): Promise<{ ignoredStale: boolean }>;
  findNearbyRiders(params: {
    lat: number;
    lng: number;
    radiusKm: number;
    limit?: number;
  }): Promise<NearbyRiderCandidate[]>;
  getRiderLocation(riderId: string): Promise<StoredRiderLocation | null>;
  removeRider(riderId: string): Promise<void>;
}

/**
 * Atomic Lua script preventing out-of-order GPS pings from overwriting newer state.
 * Returns 1 if updated, 0 if ignored as stale.
 */
const UPDATE_LOCATION_LUA = `
local locKey = KEYS[1]
local geoKey = KEYS[2]
local seenKey = KEYS[3]

local riderId = ARGV[1]
local lat = ARGV[2]
local lng = ARGV[3]
local receivedAtMs = ARGV[4]
local clientTsMs = ARGV[5]
local sequence = ARGV[6]
local offlineTtlSec = tonumber(ARGV[7])
local locTtlSec = 600

if sequence ~= '' then
  local prevSeq = redis.call('HGET', locKey, 'seq')
  if prevSeq and tonumber(sequence) < tonumber(prevSeq) then
    return 0
  end
elseif clientTsMs ~= '' then
  local prevTs = redis.call('HGET', locKey, 'client_ts_ms')
  if prevTs and tonumber(clientTsMs) < tonumber(prevTs) then
    return 0
  end
end

redis.call('HSET', locKey,
  'lat', lat,
  'lng', lng,
  'received_at_ms', receivedAtMs,
  'client_ts_ms', clientTsMs,
  'seq', sequence
)
redis.call('EXPIRE', locKey, locTtlSec)
-- IMPORTANT: Redis GEOADD expects longitude FIRST, then latitude
redis.call('GEOADD', geoKey, lng, lat, riderId)
redis.call('SET', seenKey, receivedAtMs, 'EX', offlineTtlSec)
return 1
`;

export function createRedisGeoIndex(redis: RedisClient): GeoIndex {
  return {
    async updateRiderLocation(input) {
      const result = await redis.eval(
        UPDATE_LOCATION_LUA,
        3,
        riderLocationKey(input.riderId),
        RIDERS_GEO_KEY,
        riderLastSeenKey(input.riderId),
        input.riderId,
        String(input.lat),
        String(input.lng),
        String(input.receivedAtMs),
        input.clientTsMs != null ? String(input.clientTsMs) : '',
        input.sequence != null ? String(input.sequence) : '',
        String(input.offlineTtlSec)
      );
      return { ignoredStale: Number(result) === 0 };
    },

    async findNearbyRiders({ lat, lng, radiusKm, limit = 50 }) {
      // IMPORTANT: Redis GEOSEARCH FROMLONLAT expects longitude FIRST, then latitude
      const raw = (await redis.call(
        'GEOSEARCH',
        RIDERS_GEO_KEY,
        'FROMLONLAT',
        String(lng),
        String(lat),
        'BYRADIUS',
        String(radiusKm),
        'km',
        'ASC',
        'COUNT',
        String(limit),
        'WITHDIST'
      )) as Array<[string, string]>;

      if (!raw || raw.length === 0) return [];

      // Filter strictly by rider:last_seen:{id} TTL (GEO members do not expire individually)
      const seenKeys = raw.map(([riderId]) => riderLastSeenKey(riderId));
      const seenValues = await redis.mget(...seenKeys);

      const candidates: NearbyRiderCandidate[] = [];
      for (let i = 0; i < raw.length; i++) {
        const entry = raw[i];
        if (!entry) continue;
        if (seenValues[i] === null) continue; // silent > 60s => offline
        candidates.push({
          riderId: entry[0],
          distanceKm: Number(entry[1]),
        });
      }
      return candidates;
    },

    async getRiderLocation(riderId) {
      const hash = await redis.hgetall(riderLocationKey(riderId));
      if (!hash.lat || !hash.lng || !hash.received_at_ms) return null;
      return {
        riderId,
        lat: Number(hash.lat),
        lng: Number(hash.lng),
        receivedAtMs: Number(hash.received_at_ms),
        clientTsMs: hash.client_ts_ms ? Number(hash.client_ts_ms) : null,
        sequence: hash.seq ? Number(hash.seq) : null,
      };
    },

    async removeRider(riderId) {
      await redis.zrem(RIDERS_GEO_KEY, riderId);
    },
  };
}
