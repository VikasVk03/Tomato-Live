import type { GeoIndex } from '../../infrastructure/redis/geo-index.js';
import type { Clock } from '../../shared/clock.js';
import { ForbiddenError, NotFoundError, UnprocessableError } from '../../shared/errors.js';
import type { AuthTokenPayload } from '../auth/auth.types.js';
import type { RidersRepository } from './riders.repository.js';

export interface LocationPingInput {
  lat: number;
  lng: number;
  timestamp?: string;
  sequence?: number;
}

export interface RidersServiceDeps {
  repo: RidersRepository;
  geoIndex: GeoIndex;
  clock: Clock;
  offlineSec: number;
  pgSyncThrottleMs?: number;
  onLocationUpdated?: (event: {
    riderId: string;
    orderIds: string[];
    lat: number;
    lng: number;
    receivedAt: string;
  }) => Promise<void>;
}

export function createRidersService(deps: RidersServiceDeps) {
  const lastPgSyncMs = new Map<string, number>();
  const throttleMs = deps.pgSyncThrottleMs ?? 15_000;

  return {
    async updateLocation(actor: AuthTokenPayload, riderId: string, input: LocationPingInput) {
      if (actor.role !== 'rider' || actor.rider_id !== riderId) {
        throw new ForbiddenError('FORBIDDEN', 'You can only update your own rider location.');
      }

      const now = deps.clock.now();
      const nowMs = now.getTime();
      let clientTsMs: number | null = null;

      if (input.timestamp !== undefined) {
        const parsed = Date.parse(input.timestamp);
        if (Number.isNaN(parsed)) {
          throw new UnprocessableError('INVALID_TIMESTAMP', 'Location timestamp is invalid.');
        }
        if (parsed > nowMs + 60_000) {
          throw new UnprocessableError(
            'INVALID_TIMESTAMP',
            'Location timestamp cannot be more than 60 seconds in the future.'
          );
        }
        clientTsMs = parsed;
      }

      const { ignoredStale } = await deps.geoIndex.updateRiderLocation({
        riderId,
        lat: input.lat,
        lng: input.lng,
        receivedAtMs: nowMs,
        clientTsMs,
        sequence: input.sequence ?? null,
        offlineTtlSec: deps.offlineSec,
      });

      if (!ignoredStale) {
        // Throttle PostgreSQL last_seen_at writes so 5s GPS pings don't churn the relational DB
        const prevSync = lastPgSyncMs.get(riderId) ?? 0;
        if (nowMs - prevSync >= throttleMs) {
          await deps.repo.touchLastSeen(riderId, now);
          lastPgSyncMs.set(riderId, nowMs);
        }

        if (deps.onLocationUpdated) {
          const orderIds = await deps.repo.findActiveOrderIds(riderId);
          if (orderIds.length > 0) {
            await deps.onLocationUpdated({
              riderId,
              orderIds,
              lat: input.lat,
              lng: input.lng,
              receivedAt: now.toISOString(),
            }).catch(() => {});
          }
        }
      }

      return {
        ok: true,
        rider_id: riderId,
        ignored_stale: ignoredStale,
        received_at: now.toISOString(),
      };
    },

    async setAvailability(actor: AuthTokenPayload, riderId: string, isOnline: boolean) {
      if (actor.role !== 'admin' && (actor.role !== 'rider' || actor.rider_id !== riderId)) {
        throw new ForbiddenError('FORBIDDEN', 'You can only update your own availability.');
      }

      const updated = await deps.repo.setAvailability(riderId, isOnline);
      if (!updated) {
        throw new NotFoundError('RIDER_NOT_FOUND', 'Rider not found.');
      }

      if (!isOnline) {
        await deps.geoIndex.removeRider(riderId);
      }

      return {
        rider_id: updated.id,
        is_online: updated.isOnline,
        capacity: updated.capacity,
      };
    },
  };
}

export type RidersService = ReturnType<typeof createRidersService>;
