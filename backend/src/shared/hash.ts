import { createHash } from 'node:crypto';

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (value !== null && typeof value === 'object') {
    const sorted: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      sorted[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return sorted;
  }
  return value;
}

/**
 * Produces a deterministic SHA-256 hex hash of any JSON-serializable payload,
 * independent of object key ordering.
 */
export function computeRequestHash(payload: unknown): string {
  const json = JSON.stringify(canonicalize(payload));
  return createHash('sha256').update(json, 'utf8').digest('hex');
}
