import { describe, expect, it, vi } from 'vitest';
import { createOsrmEtaCalculator } from '../../src/modules/delivery/osrm-eta-calculator.js';

const NOW = new Date('2026-12-27T05:00:00.000Z');
const RIDER = { lat: 19.21, lng: 72.97 };
const REST = { lat: 19.2183, lng: 72.9781 };
const CUST = { lat: 19.245, lng: 72.978 };

describe('OSRM Realtime ETA Calculator', () => {
  it('calls OSRM with 3 waypoints before PICKED_UP and 2 waypoints after, and caches results', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        code: 'Ok',
        routes: [{ duration: 545, distance: 4230 }],
      }),
    }) as unknown as typeof fetch;

    const calc = createOsrmEtaCalculator({
      baseUrl: 'http://osrm.local:5000',
      cacheTtlSec: 20,
      fetchImpl: fetchMock,
    });

    const res1 = await calc.calculateAsync!({
      status: 'READY',
      riderLocation: RIDER,
      restaurantLocation: REST,
      deliveryLocation: CUST,
      now: NOW,
    });

    expect(res1).toEqual({
      estimated_minutes: 10, // ceil(545/60)
      distance_km: 4.23,
      updated_at: NOW.toISOString(),
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[0]![0]).toBe(
      `http://osrm.local:5000/route/v1/driving/${RIDER.lng},${RIDER.lat};${REST.lng},${REST.lat};${CUST.lng},${CUST.lat}?overview=false`
    );

    // Second call within TTL hits cache
    const res2 = await calc.calculateAsync!({
      status: 'READY',
      riderLocation: { lat: 19.2102, lng: 72.9702 },
      restaurantLocation: REST,
      deliveryLocation: CUST,
      now: new Date(NOW.getTime() + 5000),
    });
    expect(res2?.estimated_minutes).toBe(10);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After PICKED_UP uses 2 waypoints (rider -> customer)
    await calc.calculateAsync!({
      status: 'PICKED_UP',
      riderLocation: RIDER,
      restaurantLocation: REST,
      deliveryLocation: CUST,
      now: NOW,
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect((fetchMock as unknown as ReturnType<typeof vi.fn>).mock.calls[1]![0]).toBe(
      `http://osrm.local:5000/route/v1/driving/${RIDER.lng},${RIDER.lat};${CUST.lng},${CUST.lat}?overview=false`
    );
  });

  it('falls back seamlessly to Haversine when OSRM fails or times out', async () => {
    const fetchFail = vi.fn().mockRejectedValue(new Error('timeout')) as unknown as typeof fetch;

    const calc = createOsrmEtaCalculator({
      baseUrl: 'http://osrm.local:5000',
      avgSpeedKmh: 25,
      fetchImpl: fetchFail,
    });

    const res = await calc.calculateAsync!({
      status: 'PICKED_UP',
      riderLocation: REST,
      restaurantLocation: REST,
      deliveryLocation: CUST,
      now: NOW,
    });

    expect(res).not.toBeNull();
    expect(res!.distance_km).toBeGreaterThan(2.5);
    expect(res!.estimated_minutes).toBeGreaterThan(0);
  });

  it('returns 0 for terminal orders without calling OSRM', async () => {
    const fetchMock = vi.fn() as unknown as typeof fetch;
    const calc = createOsrmEtaCalculator({
      baseUrl: 'http://osrm.local:5000',
      fetchImpl: fetchMock,
    });

    const res = await calc.calculateAsync!({
      status: 'DELIVERED',
      riderLocation: CUST,
      restaurantLocation: REST,
      deliveryLocation: CUST,
      now: NOW,
    });
    expect(res).toEqual({
      estimated_minutes: 0,
      distance_km: 0,
      updated_at: NOW.toISOString(),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
