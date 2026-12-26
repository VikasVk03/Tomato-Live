/**
 * Converts a major currency amount (e.g., 450.75 INR) to exact integer minor units (45075 paise).
 */
export function toMinorUnits(amount: number): bigint {
  return BigInt(Math.round(amount * 100));
}

/**
 * Converts integer minor units (45075) back to major currency number (450.75).
 */
export function fromMinorUnits(minor: bigint | string | number): number {
  const num = typeof minor === 'bigint' ? Number(minor) : Number(minor);
  return Math.round(num) / 100;
}

export function computeLineTotalMinor(quantity: number, unitPriceMinor: bigint): bigint {
  return BigInt(quantity) * unitPriceMinor;
}
