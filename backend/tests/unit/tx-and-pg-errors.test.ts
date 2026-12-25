import type pg from 'pg';
import { describe, expect, it, vi } from 'vitest';
import {
  getPgConstraintName,
  getPgErrorCode,
  isCheckViolation,
  isForeignKeyViolation,
  isRetryableTxError,
  isUniqueViolation,
} from '../../src/infrastructure/database/pg-errors.js';
import { withTransaction } from '../../src/infrastructure/database/tx-manager.js';

function createFakePool(queriesImpl: (sql: string) => Promise<unknown>) {
  const queries: string[] = [];
  const release = vi.fn();
  const client = {
    query: vi.fn(async (sql: string) => {
      queries.push(sql);
      return queriesImpl(sql);
    }),
    release,
  };
  const pool = {
    connect: vi.fn(async () => client),
  } as unknown as pg.Pool;

  return { pool, client, release, queries };
}

describe('Slice 02 — pg-errors & withTransaction', () => {
  it('classifies PostgreSQL error codes accurately', () => {
    const uniqueErr = { code: '23505', constraint: 'uq_one_active_assignment_per_order' };
    expect(getPgErrorCode(uniqueErr)).toBe('23505');
    expect(getPgConstraintName(uniqueErr)).toBe('uq_one_active_assignment_per_order');
    expect(isUniqueViolation(uniqueErr)).toBe(true);
    expect(isUniqueViolation(uniqueErr, 'uq_one_active_assignment_per_order')).toBe(true);
    expect(isUniqueViolation(uniqueErr, 'other_constraint')).toBe(false);
    expect(isForeignKeyViolation({ code: '23503' })).toBe(true);
    expect(isCheckViolation({ code: '23514' })).toBe(true);
    expect(isRetryableTxError({ code: '40P01' })).toBe(true);
    expect(isRetryableTxError({ code: '40001' })).toBe(true);
    expect(isRetryableTxError(uniqueErr)).toBe(false);
  });

  it('commits on success and always releases the client', async () => {
    const { pool, release, queries } = createFakePool(async () => ({ rows: [] }));

    const result = await withTransaction(pool, async (client) => {
      await client.query('SELECT 1');
      return 42;
    });

    expect(result).toBe(42);
    expect(queries).toEqual(['BEGIN', 'SELECT 1', 'COMMIT']);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('rolls back on permanent error without retrying', async () => {
    const { pool, release, queries } = createFakePool(async () => ({ rows: [] }));

    await expect(
      withTransaction(pool, async () => {
        throw Object.assign(new Error('duplicate'), { code: '23505' });
      })
    ).rejects.toThrow('duplicate');

    expect(queries).toEqual(['BEGIN', 'ROLLBACK']);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('retries deadlock (40P01) up to maxRetries and succeeds', async () => {
    let attempts = 0;
    const { pool, release } = createFakePool(async () => ({ rows: [] }));

    const value = await withTransaction(
      pool,
      async () => {
        attempts++;
        if (attempts < 2) {
          throw Object.assign(new Error('deadlock detected'), { code: '40P01' });
        }
        return 'ok';
      },
      { maxRetries: 2, baseDelayMs: 1 }
    );

    expect(value).toBe('ok');
    expect(attempts).toBe(2);
    expect(release).toHaveBeenCalledTimes(2);
  });
});
