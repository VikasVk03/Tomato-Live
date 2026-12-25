import pg from 'pg';
import type { AppEnv } from '../../config/env.js';

const { Pool } = pg;

export type DbPool = pg.Pool;

export function createDbPool(env: Pick<AppEnv, 'DATABASE_URL' | 'DB_POOL_MAX'>): DbPool {
  return new Pool({
    connectionString: env.DATABASE_URL,
    max: env.DB_POOL_MAX,
    connectionTimeoutMillis: 3000,
    idleTimeoutMillis: 30000,
    statement_timeout: 5000,
  });
}

export async function pingDatabase(
  pool: DbPool,
  onError?: (err: unknown) => void
): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (err) {
    onError?.(err);
    return false;
  }
}
