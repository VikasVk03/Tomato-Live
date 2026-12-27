import { describe, expect, it, vi } from 'vitest';
import type { GeoIndex } from '../../src/infrastructure/redis/geo-index.js';
import type { DispatchRepository } from '../../src/modules/dispatch/dispatch.repository.js';
import { createDispatchService } from '../../src/modules/dispatch/dispatch.service.js';

function makeMocks() {
  const repo: DispatchRepository = {
    findOrderForDispatch: vi.fn(async () => ({
      orderId: 'order-1',
      status: 'READY',
      restaurantId: 'rest-1',
      restaurantLat: 19.2183,
      restaurantLng: 72.9781,
      hasActiveAssignment: false,
      hasPendingOffer: false,
    })),
    reserveCapacityAndCreateOffer: vi.fn(async () => ({
      ok: true as const,
      offerId: 'offer-1',
      expiresAt: new Date('2026-12-26T10:00:30.000Z'),
    })),
    listPendingOffersForRider: vi.fn(async () => [
      { offer_id: 'offer-1', order_id: 'order-1', expires_at: '2026-12-26T10:00:30.000Z' },
    ]),
    riderExists: vi.fn(async () => true),
    acceptOfferAtomic: vi.fn(async () => ({
      ok: true as const,
      assignment: {
        assignment_id: 'assign-1',
        order_id: 'order-1',
        offer_id: 'offer-1',
        rider_id: 'r-2',
        status: 'ACTIVE' as const,
        assigned_at: '2026-12-26T10:00:05.000Z',
      },
    })),
    rejectOfferAtomic: vi.fn(async () => ({ ok: true as const, offerId: 'offer-1', orderId: 'order-1' })),
    expireOfferAtomic: vi.fn(async () => ({ expired: true, orderId: 'order-1', riderId: 'r-1' })),
    findOverduePendingOffers: vi.fn(async () => []),
  };

  const geoIndex: GeoIndex = {
    updateRiderLocation: vi.fn(async () => ({ ignoredStale: false })),
    findNearbyRiders: vi.fn(async () => [
      { riderId: 'r-1', distanceKm: 0.5 },
      { riderId: 'r-2', distanceKm: 1.0 },
    ]),
    getRiderLocation: vi.fn(async () => null),
    removeRider: vi.fn(async () => {}),
  };

  return { repo, geoIndex };
}

describe('Slice 07 — Dispatch Service', () => {
  it('skips full/excluded riders and offers the nearest eligible rider', async () => {
    const { repo, geoIndex } = makeMocks();
    (repo.reserveCapacityAndCreateOffer as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce({ ok: false, reason: 'RIDER_CAPACITY_FULL' })
      .mockResolvedValueOnce({
        ok: true,
        offerId: 'offer-2',
        expiresAt: new Date('2026-12-26T10:00:30.000Z'),
      });
    const onOfferCreated = vi.fn(async () => {});

    const service = createDispatchService({
      repo,
      geoIndex,
      offerTimeoutSec: 30,
      offlineSec: 60,
      initialRadiusKm: 3,
      maxRadiusKm: 12,
      onOfferCreated,
    });

    const outcome = await service.dispatchOrder({
      orderId: 'order-1',
      excludedRiderIds: [],
      attempt: 1,
    });

    expect(outcome).toMatchObject({ status: 'OFFERED', offerId: 'offer-2', riderId: 'r-2' });
    expect(onOfferCreated).toHaveBeenCalledTimes(1);
  });

  it('expands search radius progressively when no rider is in initial radius', async () => {
    const { repo, geoIndex } = makeMocks();
    (geoIndex.findNearbyRiders as ReturnType<typeof vi.fn>)
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([{ riderId: 'r-far', distanceKm: 4.5 }]);

    const service = createDispatchService({
      repo,
      geoIndex,
      offerTimeoutSec: 30,
      offlineSec: 60,
      initialRadiusKm: 3,
      maxRadiusKm: 12,
    });

    const outcome = await service.dispatchOrder({
      orderId: 'order-1',
      excludedRiderIds: [],
      attempt: 1,
    });

    expect(geoIndex.findNearbyRiders).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ radiusKm: 3 })
    );
    expect(geoIndex.findNearbyRiders).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ radiusKm: 6 })
    );
    expect(outcome.status).toBe('OFFERED');
  });

  it('maps expired offer to 410 GoneError and blocks cross-rider accept (BOLA)', async () => {
    const { repo, geoIndex } = makeMocks();
    (repo.acceptOfferAtomic as ReturnType<typeof vi.fn>).mockResolvedValueOnce({
      ok: false,
      code: 'OFFER_EXPIRED',
      message: 'Offer expired.',
    });

    const service = createDispatchService({
      repo,
      geoIndex,
      offerTimeoutSec: 30,
      offlineSec: 60,
      initialRadiusKm: 3,
      maxRadiusKm: 12,
    });

    await expect(
      service.acceptOffer({ sub: 'u1', role: 'rider', rider_id: 'r-1' }, 'r-1', 'offer-1')
    ).rejects.toMatchObject({ statusCode: 410, code: 'OFFER_EXPIRED' });

    await expect(
      service.acceptOffer({ sub: 'u2', role: 'rider', rider_id: 'r-2' }, 'r-1', 'offer-1')
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });
  });
});
