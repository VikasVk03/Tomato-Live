import { describe, expect, it } from 'vitest';
import { canTransitionOrder } from '../../src/modules/orders/order-state-machine.js';
import { computeRequestHash } from '../../src/shared/hash.js';
import { computeLineTotalMinor, fromMinorUnits, toMinorUnits } from '../../src/shared/money.js';

describe('Slice 04 — Money, Canonical Hash & Order State Machine', () => {
  it('computes exact minor-unit money math without float drift', () => {
    const unit = toMinorUnits(19.99);
    expect(unit).toBe(1999n);
    const line = computeLineTotalMinor(3, unit);
    expect(line).toBe(5997n);
    expect(fromMinorUnits(line)).toBe(59.97);
    expect(fromMinorUnits(toMinorUnits(0.1) + toMinorUnits(0.2))).toBe(0.3);
  });

  it('produces identical SHA-256 request hashes regardless of key ordering', () => {
    const a = { restaurant_id: 'r1', items: [{ name: 'Burger', quantity: 2, unit_price: 150 }] };
    const b = { items: [{ unit_price: 150, name: 'Burger', quantity: 2 }], restaurant_id: 'r1' };
    const c = { restaurant_id: 'r1', items: [{ name: 'Burger', quantity: 3, unit_price: 150 }] };

    expect(computeRequestHash(a)).toBe(computeRequestHash(b));
    expect(computeRequestHash(a)).not.toBe(computeRequestHash(c));
  });

  it('enforces payment gate on PLACED -> ACCEPTED', () => {
    expect(
      canTransitionOrder({
        from: 'PLACED',
        to: 'ACCEPTED',
        role: 'restaurant',
        paymentStatus: 'PENDING',
      })
    ).toMatchObject({ allowed: false, code: 'PAYMENT_REQUIRED' });

    expect(
      canTransitionOrder({
        from: 'PLACED',
        to: 'ACCEPTED',
        role: 'restaurant',
        paymentStatus: 'SUCCEEDED',
      })
    ).toEqual({ allowed: true });
  });

  it('allows the full legal happy path with proper roles', () => {
    expect(
      canTransitionOrder({ from: 'PLACED', to: 'ACCEPTED', role: 'restaurant', paymentStatus: 'SUCCEEDED' })
    ).toEqual({ allowed: true });
    expect(
      canTransitionOrder({ from: 'ACCEPTED', to: 'READY', role: 'restaurant', paymentStatus: 'SUCCEEDED' })
    ).toEqual({ allowed: true });
    expect(
      canTransitionOrder({ from: 'READY', to: 'PICKED_UP', role: 'rider', paymentStatus: 'SUCCEEDED' })
    ).toEqual({ allowed: true });
    expect(
      canTransitionOrder({ from: 'PICKED_UP', to: 'DELIVERED', role: 'rider', paymentStatus: 'SUCCEEDED' })
    ).toEqual({ allowed: true });
  });

  it('rejects illegal jumps and wrong roles', () => {
    expect(
      canTransitionOrder({ from: 'PLACED', to: 'READY', role: 'restaurant', paymentStatus: 'SUCCEEDED' })
    ).toMatchObject({ allowed: false, code: 'INVALID_STATE_TRANSITION' });

    expect(
      canTransitionOrder({ from: 'PLACED', to: 'DELIVERED', role: 'admin', paymentStatus: 'SUCCEEDED' })
    ).toMatchObject({ allowed: false, code: 'INVALID_STATE_TRANSITION' });

    expect(
      canTransitionOrder({ from: 'DELIVERED', to: 'CANCELLED', role: 'admin', paymentStatus: 'SUCCEEDED' })
    ).toMatchObject({ allowed: false, code: 'INVALID_STATE_TRANSITION' });

    expect(
      canTransitionOrder({ from: 'ACCEPTED', to: 'READY', role: 'customer', paymentStatus: 'SUCCEEDED' })
    ).toMatchObject({ allowed: false, code: 'FORBIDDEN' });

    expect(
      canTransitionOrder({ from: 'ACCEPTED', to: 'CANCELLED', role: 'customer', paymentStatus: 'SUCCEEDED' })
    ).toMatchObject({ allowed: false, code: 'FORBIDDEN' });

    expect(
      canTransitionOrder({ from: 'PLACED', to: 'CANCELLED', role: 'customer', paymentStatus: 'PENDING' })
    ).toEqual({ allowed: true });
  });
});
