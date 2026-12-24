import pg from 'pg';
import { config } from '../lib/config.js';

let pool;

export async function connectDB() {
  pool = new pg.Pool({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : false,
  });
  // A dropped idle connection must not stop the server. The pool opens a new one.
  pool.on('error', (err) => console.error('PostgreSQL:', err.message));
  await pool.query('SELECT 1');
  return pool;
}

export function getDB() {
  if (!pool) throw new Error('Call connectDB() first');
  return pool;
}
