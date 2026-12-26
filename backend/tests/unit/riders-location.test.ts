import { describe, expect, it, vi } from 'vitest';
import type { GeoIndex } from '../../src/infrastructure/redis/geo-index.js';
import type { RidersRepository } from '../../src/modules/riders/riders.repository.js';
import { createRidersService } from '../../src/modules/riders/riders.service.js';
import { fixedClock } from '../../src/shared/clock.js';

function makeMocks() {
  const repo: RidersRepository = {
    findById: vi.fn(),
    touchLastSeen: vi.fn(async () => {}),
    setAvailability: vi.fn(async (id, isOnline) => ({
      id,
      capacity: 2,
      isActive: true,
      isOnline,
      lastSeenAt: new Date(),
    })),
    findActiveOrderIds: vi.fn(async () => ['order-1']),
  };

  const geoIndex: GeoIndex = {
    updateRiderLocation: vi.fn(async () => ({ ignoredStale: false })),
    findNearbyRiders: vi.fn(async () => []),
    getRiderLocation: vi.fn(async () => null),
    removeRider: vi.fn(async () => {}),
  };

  return { repo, geoIndex };
}

describe('Slice 06 — Riders Location Service', () => {
  it('blocks a rider from updating another rider location (BOLA)', async () => {
    const { repo, geoIndex } = makeMocks();
    const service = createRidersService({
      repo,
      geoIndex,
      clock: fixedClock('2026-12-25T10:00:00.000Z'),
      offlineSec: 60,
    });

    await expect(
      service.updateLocation(
        { sub: 'u1', role: 'rider', rider_id: 'rider-a' },
        'rider-b',
        { lat: 19.2183, lng: 72.9781 }
      )
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });

  it('rejects future timestamps more than 60 seconds ahead', async () => {
    const { repo, geoIndex } = makeMocks();
    const service = createRidersService({
      repo,
      geoIndex,
      clock: fixedClock('2026-12-25T10:00:00.000Z'),
      offlineSec: 60,
    });

    await expect(
      service.updateLocation(
        { sub: 'u1', role: 'rider', rider_id: 'rider-a' },
        'rider-a',
        { lat: 19.2183, lng: 72.9781, timestamp: '2026-12-25T10:05:00.000Z' }
      )
    ).rejects.toMatchObject({ statusCode: 422, code: 'INVALID_TIMESTAMP' });
  });

  it('throttles PostgreSQL last_seen_at sync and emits location event for active orders', async () => {
    const { repo, geoIndex } = makeMocks();
    const onLocationUpdated = vi.fn(async () => {});
    let currentTime = '2026-12-25T10:00:00.000Z';

    const service = createRidersService({
      repo,
      geoIndex,
      clock: { now: () => new Date(currentTime) },
      offlineSec: 60,
      pgSyncThrottleMs: 15_000,
      onLocationUpdated,
    });

    await service.updateLocation(
      { sub: 'u1', role: 'rider', rider_id: 'rider-a' },
      'rider-a',
      { lat: 19.2183, lng: 72.9781, sequence: 1 }
    );
    expect(repo.touchLastSeen).toHaveBeenCalledTimes(1);
    expect(onLocationUpdated).toHaveBeenCalledTimes(1);

    // 5 seconds later: Redis & SSE update, PG sync throttled
    currentTime = '2026-12-25T10:00:05.000Z';
    await service.updateLocation(
      { sub: 'u1', role: 'rider', rider_id: 'rider-a' },
      'rider-a',
      { lat: 19.219, lng: 72.979, sequence: 2 }
    );
    expect(repo.touchLastSeen).toHaveBeenCalledTimes(1);
    expect(onLocationUpdated).toHaveBeenCalledTimes(2);
  });

  it('skips DB sync and SSE emission when Redis ignores a stale out-of-order ping', async () => {
    const { repo, geoIndex } = makeMocks();
    (geoIndex.updateRiderLocation as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ignoredStale: true,
    });
    const onLocationUpdated = vi.fn(async () => {});

    const service = createRidersService({
      repo,
      geoIndex,
      clock: fixedClock('2026-12-25T10:00:00.000Z'),
      offlineSec: 60,
      onLocationUpdated,
    });

    const res = await service.updateLocation(
      { sub: 'u1', role: 'rider', rider_id: 'rider-a' },
      'rider-a',
      { lat: 19.2183, lng: 72.9781, sequence: 1 }
    );
    expect(res.ignored_stale).toBe(true);
    expect(repo.touchLastSeen).not.toHaveBeenCalled();
    expect(onLocationUpdated).not.toHaveBeenCalled();
  });
});
