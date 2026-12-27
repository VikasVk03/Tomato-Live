export interface SurgeSnapshot {
  pending_ready_orders: number;
  online_riders: number;
  demand_supply_ratio: number;
  multiplier: number;
  level: 'NORMAL' | 'BUSY' | 'PEAK' | 'HIGH_SURGE';
}

/**
 * Computes a deterministic surge multiplier from live demand (READY unassigned orders)
 * divided by supply (online fresh riders).
 */
export function computeSurgeMultiplier(
  pendingReadyOrders: number,
  onlineRiders: number
): SurgeSnapshot {
  const safeDemand = Math.max(0, pendingReadyOrders);
  const safeSupply = Math.max(0, onlineRiders);

  const ratio =
    safeSupply === 0 ? (safeDemand > 0 ? safeDemand : 0) : Number((safeDemand / safeSupply).toFixed(2));

  let multiplier = 1.0;
  let level: SurgeSnapshot['level'] = 'NORMAL';

  if (ratio >= 2.5) {
    multiplier = 2.0;
    level = 'HIGH_SURGE';
  } else if (ratio >= 1.5) {
    multiplier = 1.5;
    level = 'PEAK';
  } else if (ratio >= 0.8) {
    multiplier = 1.2;
    level = 'BUSY';
  }

  return {
    pending_ready_orders: safeDemand,
    online_riders: safeSupply,
    demand_supply_ratio: ratio,
    multiplier,
    level,
  };
}

/**
 * Scores a candidate rider for dispatch (lower score = higher priority).
 * Balances distance, remaining capacity under surge, and optional route-batching bonus.
 */
export function scoreRiderCandidate(params: {
  distanceKm: number;
  surgeMultiplier: number;
  remainingCapacity: number;
  isBatchCompatible: boolean;
}): number {
  const distanceCost = params.distanceKm;
  // During surge, slightly reward riders with more free capacity to prevent overloading one rider
  const capacityBonus = params.surgeMultiplier >= 1.2 ? params.remainingCapacity * 0.4 : 0;
  // Reward 2-order route batching when pickup & dropoff lie in the same corridor
  const batchBonus = params.isBatchCompatible ? 1.5 : 0;

  return Number((distanceCost - capacityBonus - batchBonus).toFixed(4));
}
