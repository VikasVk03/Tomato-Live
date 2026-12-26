import { describe, expect, it, vi } from 'vitest';
import type { GeoIndex } from '../../src/infrastructure/redis/geo-index.js';
import {
  createHaversineEtaCalculator,
  haversineDistanceKm,
} from '../../src/modules/delivery/eta-calculator.js';
import {
  createTrackingService,
  type TrackingRepository,
} from '../../src/modules/tracking/tracking.service.js';
import { fixedClock } from '../../src/shared/clock.js';

describe('Slice 08 — ETA Calculator & Tracking Service', () => {
  it('computes accurate Haversine distance and monotonic decreasing ETA', () => {
    const restaurant = { lat: 19.2183, lng: 72.9781 };
    const customer = { lat: 19.2453, lng: 72.9781 }; // ~3.0 km north
    const nearCustomer = { lat: 19.2363, lng: 72.9781 }; // ~1.0 km south of customer

    expect(haversineDistanceKm(restaurant, restaurant)).toBe(0);
    const fullDist = haversineDistanceKm(restaurant, customer);
    expect(fullDist).toBeGreaterThan(2.9);
    expect(fullDist).toBeLessThan(3.1);

    const calc = createHaversineEtaCalculator(25);
    const now = new Date('2026-12-26T10:00:00.000Z');

    const farEta = calc.calculate({
      status: 'PICKED_UP',
      riderLocation: restaurant,
      restaurantLocation: restaurant,
      deliveryLocation: customer,
      now,
    })!;
    const closeEta = calc.calculate({
      status: 'PICKED_UP',
      riderLocation: nearCustomer,
      restaurantLocation: restaurant,
      deliveryLocation: customer,
      now,
    })!;
    const doneEta = calc.calculate({
      status: 'DELIVERED',
      riderLocation: customer,
      restaurantLocation: restaurant,
      deliveryLocation: customer,
      now,
    })!;

    expect(farEta.estimated_minutes).toBeGreaterThan(closeEta.estimated_minutes);
    expect(doneEta.estimated_minutes).toBe(0);
    expect(doneEta.distance_km).toBe(0);
  });

  it('authorizes tracking snapshot and blocks cross-customer access (BOLA)', async () => {
    const repo: TrackingRepository = {
      findOrderForTracking: vi.fn(async () => ({
        orderId: 'order-1',
        customerId: 'cust-a',
        restaurantId: 'rest-1',
        status: 'PICKED_UP' as const,
        restaurantLat: 19.2183,
        restaurantLng: 72.9781,
        deliveryLat: 19.2453,
        deliveryLng: 72.9781,
        assignedRiderId: 'rider-1',
        updatedAt: new Date('2026-12-26T10:00:00.000Z'),
      })),
    };

    const geoIndex: GeoIndex = {
      updateRiderLocation: vi.fn(async () => ({ ignoredStale: false })),
      findNearbyRiders: vi.fn(async () => []),
      getRiderLocation: vi.fn(async () => ({
        riderId: 'rider-1',
        lat: 19.23,
        lng: 72.9781,
        receivedAtMs: Date.parse('2026-12-26T10:00:05.000Z'),
        clientTsMs: null,
        sequence: 10,
      })),
      removeRider: vi.fn(async () => {}),
    };

    const service = createTrackingService({
      repo,
      geoIndex,
      etaCalculator: createHaversineEtaCalculator(25),
      clock: fixedClock('2026-12-26T10:00:05.000Z'),
    });

    await expect(
      service.getSnapshot({ sub: 'u2', role: 'customer', customer_id: 'cust-b' }, 'order-1')
    ).rejects.toMatchObject({ statusCode: 403, code: 'FORBIDDEN' });

    const snap = await service.getSnapshot(
      { sub: 'u1', role: 'customer', customer_id: 'cust-a' },
      'order-1'
    );
    expect(snap.order_id).toBe('order-1');
    expect(snap.status).toBe('PICKED_UP');
    expect(snap.rider?.id).toBe('rider-1');
    expect(snap.eta?.estimated_minutes).toBeGreaterThan(0);
  });
});
