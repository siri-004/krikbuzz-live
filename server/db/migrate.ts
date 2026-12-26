import fs from 'fs';
import path from 'path';
import { loadConfig } from '../src/config';
import { closePool, createPool } from './pool';

async function runMigrations(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config);
  const schemaPath = path.resolve(__dirname, 'schema.sql');
  const sql = fs.readFileSync(schemaPath, 'utf8');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(sql);
    await client.query('COMMIT');
    console.log('[migrate] Schema migration applied successfully.');
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[migrate] Migration failed and was rolled back:', err);
    process.exitCode = 1;
  } finally {
    client.release();
    await closePool(pool);
  }
}

runMigrations();
