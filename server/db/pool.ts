import { Pool } from 'pg';
import { AppConfig } from '../src/config';

export function createPool(config: Pick<AppConfig, 'databaseUrl' | 'databaseSsl'>): Pool {
  if (!config.databaseUrl) {
    throw new Error('DATABASE_URL is required to initialize the PostgreSQL pool');
  }

  const pool = new Pool({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });

  pool.on('error', (err) => {
    console.error('[db] Unexpected idle PostgreSQL client error:', err.message);
  });

  return pool;
}

export async function checkDbHealth(pool: Pool): Promise<boolean> {
  try {
    await pool.query('SELECT 1');
    return true;
  } catch (err) {
    console.error('[db] Health check failed:', err instanceof Error ? err.message : err);
    return false;
  }
}

export async function closePool(pool: Pool): Promise<void> {
  await pool.end();
}
