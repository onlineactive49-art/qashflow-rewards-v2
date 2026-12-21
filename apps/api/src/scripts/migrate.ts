import * as fs from 'fs';
import * as path from 'path';
import { Pool } from 'pg';
import { ENV } from '../common/config/env';

async function runMigrations(): Promise<void> {
  const pool = new Pool({ connectionString: ENV.DATABASE_URL });
  const migrationsDir = path.resolve(__dirname, '../../migrations');

  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        filename   VARCHAR(255) PRIMARY KEY,
        applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );
    `);

    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    for (const file of files) {
      const check = await pool.query('SELECT 1 FROM schema_migrations WHERE filename = $1', [file]);
      if (check.rowCount && check.rowCount > 0) {
        console.log(`[migrate] Skipping already applied: ${file}`);
        continue;
      }

      const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query(sql);
        await client.query('INSERT INTO schema_migrations (filename) VALUES ($1)', [file]);
        await client.query('COMMIT');
        console.log(`[migrate] Applied: ${file}`);
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
    }
    console.log('[migrate] All migrations up to date.');
  } finally {
    await pool.end();
  }
}

runMigrations().catch((err) => {
  console.error('[migrate] Failed:', err);
  process.exit(1);
});
