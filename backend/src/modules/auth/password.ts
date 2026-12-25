import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(scrypt);
const KEY_LENGTH = 64;

/**
 * Hashes a password with Node's memory-hard scrypt KDF + random 16-byte salt.
 * Format: scrypt$<saltHex>$<derivedKeyHex>
 */
export async function hashPassword(plain: string): Promise<string> {
  const salt = randomBytes(16).toString('hex');
  const derived = (await scryptAsync(plain, salt, KEY_LENGTH)) as Buffer;
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

/**
 * Verifies a password in constant time using crypto.timingSafeEqual.
 */
export async function verifyPassword(plain: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') {
    return false;
  }
  const [, salt, hashHex] = parts;
  if (!salt || !hashHex) return false;

  const expected = Buffer.from(hashHex, 'hex');
  const actual = (await scryptAsync(plain, salt, expected.length)) as Buffer;
  if (actual.length !== expected.length) return false;

  return timingSafeEqual(actual, expected);
}
