import type pg from 'pg';
import { isRetryableTxError } from './pg-errors.js';

export type DbClient = pg.Pool | pg.PoolClient;

export interface TransactionOptions {
  maxRetries?: number;
  baseDelayMs?: number;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function withTransaction<T>(
  pool: pg.Pool,
  fn: (client: pg.PoolClient) => Promise<T>,
  options: TransactionOptions = {}
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const baseDelayMs = options.baseDelayMs ?? 15;

  for (let attempt = 1; ; attempt++) {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {
        // Ignore rollback failure so the original error propagates
      });
      if (isRetryableTxError(err) && attempt <= maxRetries) {
        const jitterMs = Math.floor(Math.random() * baseDelayMs * attempt);
        await sleep(baseDelayMs * attempt + jitterMs);
        continue;
      }
      throw err;
    } finally {
      client.release();
    }
  }
}
