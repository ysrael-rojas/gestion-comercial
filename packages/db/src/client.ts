import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import { Pool } from 'pg';
import * as schema from './schema/index.js';

export type AppDatabase = NodePgDatabase<typeof schema>;

export interface DbConnection {
  pool: Pool;
  db: AppDatabase;
}

export function createDb(connectionString: string): DbConnection {
  const pool = new Pool({
    connectionString,
    connectionTimeoutMillis: 10_000,
    idleTimeoutMillis: 30_000,
    keepAlive: true,
  });
  pool.on('error', (err) => {
    console.error('[db] Unexpected idle client error:', err.message);
  });
  const db = drizzle(pool, { schema });
  return { pool, db };
}
