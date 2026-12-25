import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from '../../config/env.js';
import { createDbPool } from './pool.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function runMigrations(): Promise<void> {
  const env = parseEnv();
  const pool = createDbPool(env);
  const migrationsDir = path.resolve(__dirname, '../../../database/migrations');

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ  NOT NULL DEFAULT now()
      );
    `);

    const entries = await readdir(migrationsDir);
    const sqlFiles = entries.filter((f) => f.endsWith('.sql')).sort();

    if (sqlFiles.length === 0) {
      process.stdout.write('No migration files found.\n');
      return;
    }

    const appliedRes = await pool.query<{ filename: string }>(
      'SELECT filename FROM schema_migrations'
    );
    const appliedSet = new Set(appliedRes.rows.map((row) => row.filename));

    let appliedCount = 0;
    for (const filename of sqlFiles) {
      if (appliedSet.has(filename)) {
        process.stdout.write(`SKIP  ${filename} (already applied)\n`);
        continue;
      }

      const fullPath = path.join(migrationsDir, filename);
      const sql = await readFile(fullPath, 'utf8');

      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [filename]);
        await client.query('COMMIT');
        process.stdout.write(`APPLY ${filename}\n`);
        appliedCount++;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
    }

    process.stdout.write(`Migrations complete. Newly applied: ${appliedCount}.\n`);
  } finally {
    await pool.end();
  }
}

runMigrations().catch((err) => {
  process.stderr.write(`Migration failed: ${err instanceof Error ? err.message : String(err)}\n`);
  process.exit(1);
});
